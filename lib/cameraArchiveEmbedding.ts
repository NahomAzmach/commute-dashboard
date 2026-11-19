import { checkRateLimitStrict } from './ratelimit';

const EMBEDDING_MODEL = '@cf/google/embeddinggemma-2';
const EMBEDDING_DIMENSIONS = 768;
const DAILY_EMBEDDING_REQUEST_LIMIT = 1800;

type CloudflareEmbeddingResponse = {
  model: string;
  data: Array<{ embedding: number[] }>;
  usage?: { prompt_tokens?: number };
};

type CloudflareApiResponse = {
  success?: boolean;
  errors?: Array<{ message?: string }>;
  result?: CloudflareEmbeddingResponse;
} & Partial<CloudflareEmbeddingResponse>;

export type CameraEmbedding = {
  vector: number[];
  inputTokens: number | null;
};

function getEmbeddingConfig(): { accountId: string; apiToken: string } {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !apiToken) {
    throw new Error(
      'Hosted embeddings are not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.',
    );
  }
  return { accountId, apiToken };
}

async function requestEmbedding(
  messages: unknown[],
): Promise<CameraEmbedding> {
  const { accountId, apiToken } = getEmbeddingConfig();
  const now = new Date();
  const nextUtcDay = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  const quotaDate = now.toISOString().slice(0, 10);
  const quota = await checkRateLimitStrict(
    `camera-archive:workers-ai:${quotaDate}`,
    DAILY_EMBEDDING_REQUEST_LIMIT,
    Math.ceil((nextUtcDay - now.getTime()) / 1000),
  );
  if (!quota.allowed) {
    throw new Error(
      `The camera archive reached its ${DAILY_EMBEDDING_REQUEST_LIMIT}-request daily embedding cap.`,
    );
  }

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${EMBEDDING_MODEL}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages, dimensions: EMBEDDING_DIMENSIONS }),
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    },
  );
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Cloudflare Workers AI failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const payload = JSON.parse(text) as CloudflareApiResponse;
  if (payload.success === false) {
    const message = payload.errors?.map((error) => error.message).filter(Boolean).join('; ');
    throw new Error(`Cloudflare Workers AI rejected the request${message ? `: ${message}` : ''}`);
  }
  const data = payload.result ?? (payload as CloudflareEmbeddingResponse);
  const vector = data.data?.[0]?.embedding;
  if (
    data.model !== EMBEDDING_MODEL ||
    !Array.isArray(vector) ||
    vector.length !== EMBEDDING_DIMENSIONS ||
    vector.some((value) => !Number.isFinite(value))
  ) {
    throw new Error('Cloudflare Workers AI returned an incompatible embedding');
  }
  const inputTokens = data.usage?.prompt_tokens;
  return {
    vector,
    inputTokens:
      typeof inputTokens === 'number' && Number.isInteger(inputTokens) ? inputTokens : null,
  };
}

export async function embedCameraImage(bytes: Uint8Array): Promise<CameraEmbedding> {
  const dataUri = `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
  return requestEmbedding([
    [
      {
        role: 'user',
        content: [{ type: 'image_url', image_url: { url: dataUri } }],
      },
    ],
  ]);
}

export async function embedCameraSearchText(query: string): Promise<number[]> {
  const result = await requestEmbedding([
    [
      {
        role: 'user',
        content: `task: search result | query: ${query.trim()}`,
      },
    ],
  ]);
  return result.vector;
}

export const CAMERA_EMBEDDING_MODEL = EMBEDDING_MODEL;
