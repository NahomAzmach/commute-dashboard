import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { captureSelectedCamera } from '../../../../lib/cameraArchiveCapture';
import { CAMERA_ARCHIVE_PILOT_IDS } from '../../../../lib/cameraArchivePilot';

export const runtime = 'nodejs';
export const maxDuration = 180;

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CAMERA_ARCHIVE_CRON_SECRET;
  const authorization = request.headers.get('authorization');
  if (!secret || !authorization) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const provided = Buffer.from(authorization);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export async function POST(request: NextRequest) {
  if (!process.env.CAMERA_ARCHIVE_CRON_SECRET) {
    return NextResponse.json(
      { ok: false, error: 'Scheduled camera capture is not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, error: 'Unauthorized.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const results: Array<Record<string, unknown>> = [];
  for (const cameraId of CAMERA_ARCHIVE_PILOT_IDS) {
    try {
      results.push(await captureSelectedCamera(cameraId, 'wsdot'));
    } catch (error) {
      results.push({
        cameraId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const failures = results.filter((result) => result.ok === false);
  return NextResponse.json(
    {
      ok: failures.length === 0,
      attempted: results.length,
      succeeded: results.length - failures.length,
      results,
    },
    {
      status: failures.length === 0 ? 200 : 207,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
