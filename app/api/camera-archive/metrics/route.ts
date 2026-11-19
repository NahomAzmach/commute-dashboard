import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getCameraArchiveConfig, supabaseRequest } from '../../../../lib/cameraArchiveStorage';
import { CAMERA_ARCHIVE_PILOT_IDS } from '../../../../lib/cameraArchivePilot';
import { checkRateLimitStrict } from '../../../../lib/ratelimit';

export const runtime = 'nodejs';
export const maxDuration = 30;

type ObservationRow = {
  camera_id: number;
  source: 'wsdot' | 'seattle';
  observed_at: string;
  source_bytes: number;
  image_bytes: number;
  vehicle_count: number | null;
  flow_value: number | null;
  flow_label: string | null;
  flow_distance_miles: number | null;
  outcome: 'stored' | 'duplicate';
  embedding_input_tokens: number | null;
};

async function getRecentObservations(
  config: ReturnType<typeof getCameraArchiveConfig>,
  cutoff: string,
): Promise<ObservationRow[]> {
  const pageSize = 1000;
  const maxRows = 5000;
  const observations: ObservationRow[] = [];

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const page = await supabaseRequest<ObservationRow[]>(
      config,
      `camera_observations?select=camera_id,source,observed_at,source_bytes,image_bytes,vehicle_count,flow_value,flow_label,flow_distance_miles,outcome,embedding_input_tokens&source=eq.wsdot&camera_id=in.(${CAMERA_ARCHIVE_PILOT_IDS.join(',')})&observed_at=gte.${encodeURIComponent(cutoff)}&order=observed_at.desc&limit=${pageSize}&offset=${offset}`,
    );
    observations.push(...page);
    if (page.length < pageSize) return observations;
  }

  throw new Error(`More than ${maxRows} camera observations were found in the last 24 hours.`);
}

export async function GET(request: NextRequest) {
  try {
    const forwardedFor =
      request.headers.get('x-vercel-forwarded-for') ??
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      'unknown';
    const rateKey = createHash('sha256').update(forwardedFor).digest('hex');
    const rate = await checkRateLimitStrict(`camera-archive-metrics:${rateKey}`, 30, 60);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Metrics limit reached. Try again in a minute.' },
        { status: 429 },
      );
    }

    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const config = getCameraArchiveConfig();
    const observations = await getRecentObservations(config, cutoff);
    const tokens = observations.reduce(
      (total, row) => total + (row.embedding_input_tokens ?? 0),
      0,
    );
    const sampledImageBytes = observations.reduce((total, row) => total + row.image_bytes, 0);
    const sampledSourceBytes = observations.reduce((total, row) => total + row.source_bytes, 0);
    const storedFrames = observations.filter((row) => row.outcome === 'stored').length;
    const storedImageBytes = observations.reduce(
      (total, row) => total + (row.outcome === 'stored' ? row.image_bytes : 0),
      0,
    );

    return NextResponse.json(
      {
        windowHours: 24,
        summary: {
          observations: observations.length,
          storedFrames,
          duplicateObservations: observations.length - storedFrames,
          sampledSourceBytes,
          sampledImageBytes,
          storedImageBytes,
          embeddingInputTokens: tokens,
        },
        observations,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Camera metrics are unavailable.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
