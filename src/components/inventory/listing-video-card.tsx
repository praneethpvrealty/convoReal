'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  CirclePlay,
  Clapperboard,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  UploadProgress,
  useSettledFlash,
} from '@/components/ui/upload-progress';
import {
  propertyVideoMaxMegabytes,
  rejectPropertyVideoPreflight,
} from '@/lib/inventory/property-video';
import {
  type PropertyVideoUploadSession,
  uploadPropertyVideoResumable,
} from '@/lib/storage/property-video-resumable';
import { storagePublicUrl } from '@/lib/storage/url';
import {
  NARRATION_LANGUAGES,
  type NarrationLanguage,
} from '@/lib/video/listing-video';
import { AI_FEATURE_COSTS } from '@/lib/credits/types';

interface VideoState {
  video_url: string | null;
  video_status: 'queued' | 'processing' | 'ready' | 'failed' | null;
  video_language: string | null;
  video_error: string | null;
  video_generated_at: string | null;
  youtube_video_id: string | null;
  youtube_status: 'queued' | 'uploading' | 'ready' | 'failed' | null;
  youtube_error: string | null;
}

/**
 * "Generate listing video" card on the property form (edit mode only —
 * the render needs saved photos). Queues the job via
 * POST /api/properties/[id]/generate-video, polls the property row
 * while queued/processing, and previews the MP4 once ready. When the
 * account has a YouTube channel connected, also surfaces the unlisted
 * YouTube copy's status with a manual upload/retry button.
 */
export function ListingVideoCard({ propertyId }: { propertyId: string }) {
  const [state, setState] = useState<VideoState | null>(null);
  const [language, setLanguage] = useState<NarrationLanguage>('en-IN');
  const [submitting, setSubmitting] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const uploadSettled = useSettledFlash();
  const [videoMaxBytes, setVideoMaxBytes] = useState<number | null>(null);
  const [uploadingYt, setUploadingYt] = useState(false);
  const [ytConnected, setYtConnected] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from('properties')
      .select(
        'video_url, video_status, video_language, video_error, video_generated_at, youtube_video_id, youtube_status, youtube_error'
      )
      .eq('id', propertyId)
      .maybeSingle();
    if (data) {
      setState(data as VideoState);
      if (data.video_language && data.video_language in NARRATION_LANGUAGES) {
        setLanguage(data.video_language as NarrationLanguage);
      }
    }
    return data as VideoState | null;
  };

  useEffect(() => {
    refresh();
    fetch(`/api/properties/${propertyId}/video-upload`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Number.isFinite(data?.maxBytes)) setVideoMaxBytes(data.maxBytes);
      })
      .catch(() => undefined);
    fetch('/api/youtube/config')
      .then((res) => res.json())
      .then((data) => setYtConnected(Boolean(data?.connected)))
      .catch(() => setYtConnected(false));
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  // Poll every 5s only while a render or YouTube upload is in flight.
  useEffect(() => {
    const active =
      state?.video_status === 'queued' ||
      state?.video_status === 'processing' ||
      state?.youtube_status === 'queued' ||
      state?.youtube_status === 'uploading';
    if (active && !pollRef.current) {
      pollRef.current = setInterval(refresh, 5000);
    } else if (!active && pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.video_status, state?.youtube_status]);

  const generate = async () => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/properties/${propertyId}/generate-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language }),
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data?.error || `Failed (HTTP ${res.status})`);
      toast.success(
        `Video queued (${AI_FEATURE_COSTS.listing_video} cr) — usually ready in about a minute.`
      );
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to queue video');
    } finally {
      setSubmitting(false);
    }
  };

  const uploadToYouTube = async () => {
    setUploadingYt(true);
    try {
      const res = await fetch(`/api/properties/${propertyId}/youtube-upload`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data?.error || `Failed (HTTP ${res.status})`);
      toast.success('YouTube upload queued.');
      await refresh();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to queue the YouTube upload'
      );
    } finally {
      setUploadingYt(false);
    }
  };

  const uploadWalkthrough = async (file: File | undefined) => {
    if (!file) return;
    const rejection = rejectPropertyVideoPreflight(file.type, file.size);
    if (rejection) {
      toast.error(rejection.error);
      return;
    }

    setUploadingVideo(true);
    setUploadProgress(0);
    uploadSettled.reset();
    try {
      const sessionResponse = await fetch(
        `/api/properties/${propertyId}/video-upload`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mimeType: file.type, size: file.size }),
        }
      );
      const sessionBody = await sessionResponse.json();
      if (!sessionResponse.ok) {
        throw new Error(
          sessionBody?.error || `Failed (HTTP ${sessionResponse.status})`
        );
      }
      const session = sessionBody.data as PropertyVideoUploadSession;
      await uploadPropertyVideoResumable(file, session, setUploadProgress);

      const res = await fetch(`/api/properties/${propertyId}/video-upload`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: session.path }),
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data?.error || `Failed (HTTP ${res.status})`);
      setState(data.data as VideoState);
      uploadSettled.flash();
      toast.success(
        data.data?.youtube_status === 'queued'
          ? 'Walkthrough uploaded — YouTube upload queued.'
          : 'Walkthrough uploaded to the property.'
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to upload walkthrough video'
      );
    } finally {
      setUploadingVideo(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const busy =
    state?.video_status === 'queued' || state?.video_status === 'processing';
  const ytBusy =
    state?.youtube_status === 'queued' || state?.youtube_status === 'uploading';
  const videoReady =
    state?.video_status === 'ready' && Boolean(state.video_url);
  // Only worker renders stamp video_generated_at — its absence means the
  // agent supplied this video themselves (WhatsApp or an editor), so the
  // generator controls would overwrite real footage.
  const isUploadedVideo = videoReady && !state?.video_generated_at;

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-4">
      <div className="flex items-center gap-2">
        <Clapperboard className="text-primary size-4" />
        <Label className="text-slate-300">Listing Video</Label>
        <Sparkles className="text-primary/70 size-3.5" />
      </div>
      <p className="text-xs text-slate-500">
        {isUploadedVideo
          ? 'Uploaded walkthrough video — shown on your public Showcase alongside the photos.'
          : `Auto-builds a WhatsApp-ready teaser from this listing's photos — motion, captions, narration in your chosen language, and music. Costs ${AI_FEATURE_COSTS.listing_video} cr per render.`}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || ytBusy || uploadingVideo}
        >
          {uploadingVideo ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Upload className="size-3.5" />
          )}
          {uploadingVideo
            ? `Uploading${uploadProgress ? ` ${uploadProgress}%` : '…'}`
            : videoReady
              ? 'Replace with walkthrough'
              : 'Upload walkthrough'}
        </Button>
        <span className="text-[11px] text-slate-500">
          {videoMaxBytes
            ? `MP4, up to ${propertyVideoMaxMegabytes(videoMaxBytes)} MB`
            : 'MP4 — limit checked for your plan'}
        </span>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,.mp4"
          className="hidden"
          onChange={(event) => void uploadWalkthrough(event.target.files?.[0])}
        />
      </div>

      {(uploadingVideo || uploadSettled.settled) && (
        <UploadProgress
          fraction={(uploadProgress ?? 0) / 100}
          finished={!uploadingVideo}
          label={uploadingVideo ? `${uploadProgress ?? 0}%` : 'Uploaded'}
        />
      )}

      {videoReady && (
        <div className="space-y-2">
          <video
            src={storagePublicUrl(state!.video_url!)}
            controls
            playsInline
            className="w-full max-w-[240px] rounded-lg border border-slate-800"
          />
          <p className="text-[11px] text-slate-500">
            Saved to this property&apos;s gallery — it plays in the Showcase
            alongside the photos.
          </p>
        </div>
      )}
      {state?.video_status === 'failed' && state.video_error && (
        <p className="text-xs text-red-400">
          Last attempt failed (credits refunded): {state.video_error}
        </p>
      )}

      {!isUploadedVideo && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as NarrationLanguage)}
            disabled={busy || submitting}
            className="h-9 rounded-lg border border-slate-700 bg-slate-800 px-2 text-xs text-slate-200"
            aria-label="Narration language"
          >
            {Object.entries(NARRATION_LANGUAGES).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            onClick={generate}
            disabled={busy || submitting}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {busy || submitting ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                {state?.video_status === 'processing'
                  ? 'Rendering…'
                  : 'Queued…'}
              </>
            ) : state?.video_status === 'ready' ? (
              <>
                <RefreshCw className="size-3.5" />
                Regenerate
              </>
            ) : (
              <>
                <Sparkles className="size-3.5" />
                Generate video
              </>
            )}
          </Button>
        </div>
      )}

      {ytConnected && state?.video_status === 'ready' && (
        <div className="space-y-2 border-t border-slate-800 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <CirclePlay className="size-3.5 text-red-500" />
            {state.youtube_status === 'ready' && state.youtube_video_id ? (
              <a
                href={`https://youtu.be/${state.youtube_video_id}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-slate-300 underline hover:text-white"
              >
                View on YouTube <ExternalLink className="size-3" />
              </a>
            ) : ytBusy ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                <Loader2 className="size-3 animate-spin" /> Uploading to
                YouTube…
              </span>
            ) : (
              <span className="text-xs text-slate-500">Not on YouTube yet</span>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={uploadToYouTube}
              disabled={ytBusy || uploadingYt}
              className="h-7 px-2 text-xs text-slate-300"
            >
              {state.youtube_status === 'ready'
                ? 'Re-upload'
                : state.youtube_status === 'failed'
                  ? 'Retry upload'
                  : 'Upload to YouTube'}
            </Button>
          </div>
          {state.youtube_status === 'failed' && state.youtube_error && (
            <p className="text-xs text-red-400">
              YouTube upload failed: {state.youtube_error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
