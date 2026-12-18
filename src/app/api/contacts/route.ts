import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { createContact } from '@/lib/contacts/create-contact';

// POST /api/contacts — create a new contact with tags, notes, and property links
// in a single server-side transaction (replaces the multi-step client writes in contact-form.tsx).
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');

    const limit = await checkRateLimit(
      `agent:createContact:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    return await createContact(ctx, body);
  } catch (err) {
    return toErrorResponse(err);
  }
}
