import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { createProperty } from '@/lib/inventory/create-property';
import { listProperties } from '@/lib/inventory/list-properties';

// GET /api/properties
// Lists properties for the user's account with pagination and filtering.
// A near search belongs on POST /api/properties/search; near_* params stay
// here for app builds that still send them in the URL.
export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const { searchParams } = new URL(request.url);
    return await listProperties(ctx, searchParams, request.headers);
  } catch (err) {
    return toErrorResponse(err);
  }
}

// POST /api/properties
// Creates a new property listing
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');

    // Rate limiting to prevent abuse
    const limit = await checkRateLimit(
      `agent:createProperty:${ctx.userId}`,
      RATE_LIMITS.adminAction // Re-use standard admin rate limits
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    return await createProperty(ctx, body);
  } catch (err) {
    return toErrorResponse(err);
  }
}
