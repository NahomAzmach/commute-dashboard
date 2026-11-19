'use client';

import { useEffect, useState } from 'react';

type Observation = {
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

type PilotMetrics = {
  windowHours: number;
  summary: {
    observations: number;
    storedFrames: number;
    duplicateObservations: number;
    sampledSourceBytes: number;
    sampledImageBytes: number;
    storedImageBytes: number;
    embeddingInputTokens: number;
  };
  observations: Observation[];
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString([], {
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function CameraArchivePilotMetrics() {
  const [metrics, setMetrics] = useState<PilotMetrics | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/camera-archive/metrics', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = (await response.json()) as PilotMetrics | { error?: string };
        if (!response.ok) {
          throw new Error('error' in body ? body.error : 'Could not load pilot metrics.');
        }
        setMetrics(body as PilotMetrics);
        setError('');
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Could not load pilot metrics.');
        }
      }
    };

    void refresh();
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);

  const sampleCounts = new Map<number, number>();
  const recentObservations: Observation[] = [];
  for (const observation of metrics?.observations ?? []) {
    const count = sampleCounts.get(observation.camera_id) ?? 0;
    if (count < 12) {
      recentObservations.push(observation);
      sampleCounts.set(observation.camera_id, count + 1);
    }
  }

  return (
    <section className="camera-pilot-metrics route-section" aria-labelledby="camera-pilot-title">
      <div className="route-heading">
        <h2 className="route-name" id="camera-pilot-title">
          I-5 BOTTLENECK PILOT
        </h2>
        <span className="route-index">SIX CAMERAS · 24H</span>
      </div>
      <p className="camera-query-note">
        Five-minute samples compare YOLO vehicle counts with the nearest WSDOT flow sensor.
        Counts are approximate; side-by-side history is for validation, not a traffic verdict.
      </p>

      {error && (
        <p className="camera-query-error" role="status">
          Pilot metrics unavailable: {error}
        </p>
      )}
      {!metrics && !error && <p className="camera-query-note">Loading pilot metrics…</p>}
      {metrics && (
        <>
          <div className="camera-pilot-summary" aria-live="polite">
            <span>{metrics.summary.observations} samples</span>
            <span>{metrics.summary.storedFrames} images stored</span>
            <span>{metrics.summary.duplicateObservations} repeats</span>
            <span>{formatBytes(metrics.summary.storedImageBytes)} stored in R2</span>
            <span>{metrics.summary.embeddingInputTokens.toLocaleString()} model input tokens</span>
          </div>
          {metrics.summary.observations > 0 && (
            <p className="camera-query-note">
              Average still: {formatBytes(Math.round(metrics.summary.sampledSourceBytes / metrics.summary.observations))}
              {' → '}
              {formatBytes(Math.round(metrics.summary.sampledImageBytes / metrics.summary.observations))} compressed.
              Model token counts come from Workers AI responses; duplicates skip embedding.
            </p>
          )}
          <p className="camera-query-note">Latest 12 samples per camera, newest first.</p>
          <div className="camera-pilot-table-wrap">
            <table className="camera-pilot-table">
              <thead>
                <tr>
                  <th>WSDOT camera</th>
                  <th>Sample time</th>
                  <th>Vehicles</th>
                  <th>Nearest sensor</th>
                  <th>Frame</th>
                </tr>
              </thead>
              <tbody>
                {recentObservations.map((observation, index) => (
                  <tr key={`${observation.camera_id}-${observation.observed_at}-${index}`}>
                    <td>{observation.camera_id}</td>
                    <td>{formatTime(observation.observed_at)}</td>
                    <td>{observation.vehicle_count ?? 'Unavailable'}</td>
                    <td>
                      {observation.flow_label
                        ? `${observation.flow_label} · ${observation.flow_distance_miles?.toFixed(2)} mi`
                        : 'No nearby reading'}
                    </td>
                    <td>{observation.outcome}</td>
                  </tr>
                ))}
                {recentObservations.length === 0 && (
                  <tr>
                    <td colSpan={5}>No samples yet. The scheduled job has not run or the migration is pending.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
