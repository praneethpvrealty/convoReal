import fs from 'fs';
import path from 'path';
import Redis from 'ioredis';
import * as Sentry from '@sentry/node';
import { processWebhook } from '../lib/whatsapp/webhook-handler';
import {
  processListingVideoJob,
  type ListingVideoJob,
} from '../lib/video/listing-video-worker';
import {
  syncPropertyVideoToYouTube,
  type YouTubeUploadJob,
} from '../lib/youtube/upload';
import {
  processAnnouncementAudioJob,
  type AnnouncementAudioJob,
} from '../lib/voice/announcement-worker';
import { processReminderAudioJob } from '../lib/voice/reminder-audio-worker';
import type { ReminderAudioJob } from '../lib/voice/reminder-audio';
import {
  processReminderClaimConfirmJob,
  type ReminderClaimConfirmJob,
} from '../lib/appointments/claim-confirm';
import { createShutdownGate } from '../lib/queue/graceful-shutdown';
import { collectDraftPhotos } from '../lib/ai/draft-photo-uploads';
import { sendOverdueDraftPreviews } from '../lib/ai/draft-preview-recovery';
import {
  sanitizeSentryEvent,
  sentryDataCollection,
} from '../lib/monitoring/sanitize';

// Helper to manually load Next.js environment files
function loadEnv() {
  const files = ['.env.local', '.env.development', '.env'];
  for (const file of files) {
    const envPath = path.resolve(process.cwd(), file);
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const equalsIdx = trimmed.indexOf('=');
        if (equalsIdx === -1) continue;
        const key = trimmed.substring(0, equalsIdx).trim();
        let value = trimmed.substring(equalsIdx + 1).trim();
        if (value.startsWith('"') && value.endsWith('"')) {
          value = value.substring(1, value.length - 1);
        } else if (value.startsWith("'") && value.endsWith("'")) {
          value = value.substring(1, value.length - 1);
        }
        if (process.env[key] === undefined) {
          process.env[key] = value;
        }
      }
      console.log(`[Worker] Loaded environment from ${file}`);
    }
  }
}

// Load env variables
loadEnv();

const sentryDsn = process.env.SENTRY_DSN;
Sentry.init({
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn) && process.env.NODE_ENV !== 'test',
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
  release: process.env.SENTRY_RELEASE,
  dataCollection: sentryDataCollection,
  tracesSampleRate: 0,
  beforeSend: sanitizeSentryEvent,
});

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  console.error('[Worker] REDIS_URL is not set. Worker cannot start.');
  process.exit(1);
}

// Connect to Redis
const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
});
const shutdownGate = createShutdownGate(() => redis.disconnect());

console.log('[Worker] Connected to Redis. Starting queue consumption...');

async function startWorker() {
  while (shutdownGate.shouldContinue()) {
    try {
      // BLPOP blocks until a payload lands on either queue: WhatsApp
      // webhook events (high frequency) or listing-video render jobs
      // (rare, CPU-heavy — processed inline so a render naturally
      // backpressures webhook consumption for its ~30s duration).
      const result = await redis.blpop(
        'whatsapp-webhooks',
        'listing-videos',
        0
      );
      if (result) {
        shutdownGate.beginWork();
        const [queueName, payloadStr] = result;

        if (queueName === 'listing-videos') {
          try {
            const job = JSON.parse(payloadStr) as
              | ListingVideoJob
              | YouTubeUploadJob
              | AnnouncementAudioJob
              | ReminderAudioJob
              | ReminderClaimConfirmJob;
            const t0 = Date.now();
            if (job.kind === 'youtube_upload') {
              console.log(
                `[Worker] YouTube upload job: property=${job.propertyId}`
              );
              // Marks the property's youtube_status failed internally
              // on operational errors — no DLQ needed.
              await syncPropertyVideoToYouTube({
                propertyId: job.propertyId,
                accountId: job.accountId,
              });
            } else if (job.kind === 'announcement_audio') {
              console.log(
                `[Worker] Announcement-audio job: announcement=${job.announcementId}`
              );
              // Marks the announcement failed + refunds internally on
              // operational errors — no DLQ needed.
              await processAnnouncementAudioJob(job);
            } else if (job.kind === 'reminder_claim_confirm') {
              console.log(
                `[Worker] Reminder-claim-confirm job: claim=${job.claimId}`
              );
              // Holds and requeues itself until the stamp lands — no
              // DLQ needed.
              await processReminderClaimConfirmJob(job);
            } else if (job.kind === 'reminder_audio') {
              console.log(
                `[Worker] Reminder-audio job: appt=${job.appointmentId} contact=${job.contactId}`
              );
              // Falls back to the reminder template internally, and on
              // total failure releases the claim so the cron retries —
              // no DLQ needed.
              await processReminderAudioJob(job);
            } else {
              console.log(
                `[Worker] Listing-video job: property=${job.propertyId} lang=${job.language}`
              );
              // Marks the property failed + refunds credits internally
              // on operational errors — no DLQ needed.
              await processListingVideoJob(job);
            }
            console.log(
              `[Worker] Listing-video job finished in ${Date.now() - t0}ms`
            );
          } catch (videoErr) {
            console.error('[Worker] Listing-video job crashed:', videoErr);
            Sentry.captureException(videoErr, {
              tags: { runtime: 'queue-worker', operation: 'media_job' },
            });
          }
          shutdownGate.finishWork();
          continue;
        }

        let body: Parameters<typeof processWebhook>[0];
        try {
          body = JSON.parse(payloadStr);
        } catch (parseErr) {
          console.error(
            '[Worker] Failed to parse payload JSON. Moving to Dead Letter Queue...',
            parseErr
          );
          Sentry.captureException(parseErr, {
            tags: { runtime: 'queue-worker', operation: 'parse_webhook' },
          });
          const dlqItem = {
            payload: payloadStr,
            error:
              'Malformed JSON payload: ' +
              (parseErr instanceof Error ? parseErr.message : String(parseErr)),
            failedAt: new Date().toISOString(),
          };
          await redis.rpush('whatsapp-webhooks-dlq', JSON.stringify(dlqItem));
          shutdownGate.finishWork();
          continue;
        }

        console.log(`[Worker] Popped job from queue. Processing...`);
        const startTime = Date.now();

        let success = false;
        const maxAttempts = 3;
        let lastError: unknown = null;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            await collectDraftPhotos(
              () => processWebhook(body),
              (photos) => {
                shutdownGate.beginWork();
                void photos.finally(() => shutdownGate.finishWork());
              }
            );
            success = true;
            break;
          } catch (processErr) {
            lastError = processErr;
            console.error(
              `[Worker] Attempt ${attempt}/${maxAttempts} failed:`,
              processErr
            );
            if (attempt < maxAttempts) {
              const delay = attempt * 2000; // 2s, 4s backoff
              console.log(`[Worker] Retrying in ${delay}ms...`);
              await new Promise((resolve) => setTimeout(resolve, delay));
            }
          }
        }

        if (success) {
          console.log(`[Worker] Processed job in ${Date.now() - startTime}ms`);
        } else {
          console.error(
            `[Worker] Job failed after ${maxAttempts} attempts. Moving to Dead Letter Queue (DLQ)...`
          );
          Sentry.captureException(lastError, {
            tags: { runtime: 'queue-worker', operation: 'process_webhook' },
          });
          const dlqItem = {
            payload: body,
            error:
              lastError instanceof Error
                ? lastError.message
                : String(lastError),
            stack: lastError instanceof Error ? lastError.stack : null,
            failedAt: new Date().toISOString(),
          };
          await redis.rpush('whatsapp-webhooks-dlq', JSON.stringify(dlqItem));
        }
        shutdownGate.finishWork();
      }
    } catch (err) {
      shutdownGate.finishWork();
      if (!shutdownGate.shouldContinue()) break;
      console.error('[Worker] Loop error:', err);
      Sentry.captureException(err, {
        tags: { runtime: 'queue-worker', operation: 'queue_loop' },
      });
      // Wait 1 second before retrying to prevent hot loops
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

const DRAFT_PREVIEW_SWEEP_MS = 30_000;
let draftPreviewSweepRunning = false;

async function sweepOverdueDraftPreviews() {
  if (draftPreviewSweepRunning || !shutdownGate.shouldContinue()) return;
  draftPreviewSweepRunning = true;
  try {
    const summary = await sendOverdueDraftPreviews();
    if (summary.due > 0) {
      console.log('[Worker] Overdue draft cards:', JSON.stringify(summary));
    }
  } catch (err) {
    console.error('[Worker] Overdue draft card sweep failed:', err);
    Sentry.captureException(err, {
      tags: { runtime: 'queue-worker', operation: 'draft_preview_sweep' },
    });
  } finally {
    draftPreviewSweepRunning = false;
  }
}

setInterval(() => {
  void sweepOverdueDraftPreviews();
}, DRAFT_PREVIEW_SWEEP_MS).unref();
void sweepOverdueDraftPreviews();

// Handle termination gracefully
process.on('SIGTERM', () => {
  console.log('[Worker] SIGTERM received. Finishing active work...');
  shutdownGate.requestShutdown();
});

process.on('SIGINT', () => {
  console.log('[Worker] SIGINT received. Finishing active work...');
  shutdownGate.requestShutdown();
});

process.on('uncaughtException', async (error) => {
  Sentry.captureException(error, {
    tags: { runtime: 'queue-worker', operation: 'uncaught_exception' },
  });
  await Sentry.flush(2_000);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  Sentry.captureException(reason, {
    tags: { runtime: 'queue-worker', operation: 'unhandled_rejection' },
  });
});

void startWorker().finally(() => Sentry.flush(2_000));
