import { NextRequest, NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { deletePipelineWithCleanup } from '@/lib/pipelines/delete-pipeline';

// DELETE /api/pipelines/[id] — delete a pipeline with its deals, their
// stored files, and their hold on their properties.
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireWriteRole('admin');
    const { id: pipelineId } = await params;

    const limit = await checkRateLimit(
      `admin:deletePipeline:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const result = await deletePipelineWithCleanup(ctx, pipelineId);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        { status: result.status }
      );
    }

    return NextResponse.json({
      data: {
        deleted: true,
        properties_not_reopened: result.propertiesNotReopened,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
