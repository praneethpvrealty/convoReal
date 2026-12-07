import { NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { MAX_PROJECT_NAME } from '@/lib/projects/project-draft';
import { researchProject } from '@/lib/projects/research';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export const maxDuration = 60;

export async function POST(request: Request) {
  let userId: string;
  try {
    const ctx = await requireWriteRole('agent');
    userId = ctx.userId;
  } catch (err) {
    return toErrorResponse(err);
  }

  const limit = await checkRateLimit(
    `agent:projectResearch:${userId}`,
    RATE_LIMITS.projectResearch
  );
  if (!limit.success) return rateLimitResponse(limit);

  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (name.length < 3 || name.length > MAX_PROJECT_NAME) {
    return NextResponse.json(
      { error: 'Enter the project name to look it up.' },
      { status: 400 }
    );
  }
  const part = (value: unknown) =>
    typeof value === 'string' ? value.trim().slice(0, 80) : '';

  try {
    const research = await researchProject({
      name,
      sublocality: part(body?.sublocality),
      city: part(body?.city),
    });
    return NextResponse.json({ data: research });
  } catch (err) {
    console.error('[POST /api/inventory/projects/research] failed:', err);
    return NextResponse.json(
      { error: 'Could not look this project up right now. Try again.' },
      { status: 502 }
    );
  }
}
