import { NextResponse } from 'next/server';

import { toErrorResponse, UserFacingError } from '@/lib/auth/account';
import {
  createContentReport,
  isUuid,
  parseReportInput,
} from '@/lib/moderation/reports';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

const IP_LIMIT = { limit: 5, windowMs: 10 * 60_000 };
const PROPERTY_DAILY_LIMIT = { limit: 50, windowMs: 86_400_000 };

export async function POST(request: Request) {
  try {
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const ipLimit = await checkRateLimit(`publicReport:ip:${ip}`, IP_LIMIT);
    if (!ipLimit.success) return rateLimitResponse(ipLimit);

    const body = (await request.json().catch(() => null)) as {
      property_id?: unknown;
    } | null;
    const input = parseReportInput(body);
    const propertyId = body?.property_id;
    if (!isUuid(propertyId))
      throw new UserFacingError('Listing not found', 404);

    const propertyLimit = await checkRateLimit(
      `publicReport:property:${propertyId}`,
      PROPERTY_DAILY_LIMIT
    );
    if (!propertyLimit.success) return rateLimitResponse(propertyLimit);

    const admin = supabaseAdmin();
    const { data: property, error } = await admin
      .from('properties')
      .select(
        'id, account_id, property_code, title, description, images, is_published'
      )
      .eq('id', propertyId)
      .maybeSingle();
    if (error) throw error;
    if (!property) throw new UserFacingError('Listing not found', 404);

    const data = await createContentReport(admin, {
      ...input,
      accountId: property.account_id as string,
      authorAccountId: property.account_id as string,
      targetType: 'property',
      targetId: propertyId,
      snapshot: {
        property_code: property.property_code,
        title: property.title,
        description: property.description,
        images: property.images,
        is_published: property.is_published,
      },
    });
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
