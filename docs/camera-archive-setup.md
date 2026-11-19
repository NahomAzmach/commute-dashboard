# Seattle camera bottleneck pilot

The pilot samples six WSDOT cameras on I-5 near the Ship Canal Bridge and
Mercer Street every five minutes. It stores distinct, compressed stills for
24 hours, uses hosted Cloudflare Workers AI EmbeddingGemma 2 for both images
and search text, and logs YOLO vehicle counts beside the nearest WSDOT flow
reading. The metrics panel on **All Cameras** shows image sizes, model-reported
input tokens, and recent count/sensor pairs so the experiment can be checked
before expanding it.

## Configure storage and hosted inference

1. Keep the R2 bucket private. Its token needs object read/write access to the
   archive bucket.
2. Change the bucket lifecycle rule for the `camera-archive/` prefix from
   30 days to **1 day**. R2 lifecycle expiration is asynchronous, so this is
   not an exact 24-hour deletion guarantee.
3. In the Supabase SQL Editor, run the migrations in order:
   [`20261102000000_camera_archive.sql`](../supabase/migrations/20261102000000_camera_archive.sql)
   and then
   [`20261103000000_camera_archive_pilot.sql`](../supabase/migrations/20261103000000_camera_archive_pilot.sql).
   The second migration adds observation history and changes database
   retention to 24 hours (cleanup runs hourly). Apply it even if the first
   migration was already applied.
4. Create a Cloudflare API token with permission to run Workers AI models in
   your account. Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` to
   `.env.local` for local tests and to the Render service environment for
   production. The token stays server-side; never use a `NEXT_PUBLIC_` name.
5. Add the R2 and Supabase server-only variables from `.env.example` to the
   Render service environment. Also set `CAMERA_ARCHIVE_CRON_SECRET` there
   to a long random secret; the same value will be configured for the
   scheduler below.
6. Configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Redis is
   used for API rate limits and the shared daily model-call cap; the archive
   fails closed when Redis is unavailable.

The web app allows at most 1,800 hosted embedding requests per UTC day across
scheduled captures, manual saves, and searches. At the planned 1,728 camera
samples/day, duplicates skip image embedding, leaving a small margin for
searches and manual tests. This is a request cap, not a guarantee of zero
cost; check the current Cloudflare and Render usage/billing pages. The cap is
shared through Redis and fails closed if Redis is unavailable.

## Enable the five-minute schedule

The Cloudflare Worker calls the protected Render route every five minutes.
It is not active until deployed:

```powershell
npx wrangler login
npx wrangler secret put CAMERA_ARCHIVE_CRON_SECRET --config services/camera-archive-scheduler/wrangler.jsonc
npx wrangler deploy --config services/camera-archive-scheduler/wrangler.jsonc
```

Use the exact secret configured on Render when Wrangler prompts for it. The
route has a fixed six-camera allowlist and processes one image at a time; it
cannot be used to schedule arbitrary cameras. The recurring request may keep
the Render service active most of the month. That is about 720 hours/month
before other activity, close to Render's 750 free instance-hour allowance;
workspace usage and provider limits can change, so this is not a promise of
free hosting.

## Check the pilot

1. Once both Supabase migrations and Render variables are configured, open
   **All Cameras**. The **I-5 Bottleneck Pilot** panel updates every minute.
2. Wait for the first scheduled run (up to five minutes). The panel reports
   samples, stored image bytes, average original/compressed image sizes,
   model-reported input tokens, YOLO vehicle counts, and each camera's latest
   WSDOT flow label.
3. Compare the recent rows over time. Vehicle count is an approximate count
   of cars, motorcycles, buses, and trucks in one still; the WSDOT flow
   category is an independent nearby sensor reading, not a direct speed
   measurement. Missing values are not zero and should not be treated as
   agreement.
4. Natural-language search covers only archived images from the last 24
   hours. Similarity scores rank results; they are not probabilities.

The only measured object so far was 72,168 bytes. If all 1,728 scheduled
samples in a day were distinct and similarly sized, that would be about
125 MB/day (about 52,000 image writes/month). The actual footprint depends on
live image sizes and duplicate detection. At 24-hour retention, that
single-image estimate is about 125 MB of rolling image storage, roughly
1.25% of R2's 10 GB-month Standard free allowance. About 52,000 writes/month
would be roughly 5.2% of R2's 1 million free monthly Class A operations.
These allowances are shared across the account.

EmbeddingGemma 2 documentation estimates about 260 input tokens/image; its
published price is 154 Neurons per million input tokens. Therefore, 1,728
unique images would be about 449,000 tokens or 69 Neurons/day, less than 1%
of Workers AI's 10,000-Neuron daily free allocation. The app's 1,800-call cap
is an additional guard; actual usage can differ. The metrics panel records
the provider-reported image input tokens and compressed sizes so these
estimates can be replaced with observed data.

The five-minute schedule could keep the Render free web service running about
720 hours/month, close to the 750 free instance hours shared by the workspace.
Outbound bandwidth and build minutes have separate limits. Check current
usage before leaving the schedule enabled; there is no guarantee this stays
free as quotas, image sizes, account usage, and provider plans change. See
[R2 pricing](https://developers.cloudflare.com/r2/pricing/),
[Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/),
and [Render free-instance limits](https://render.com/docs/free).

Manual **Save and index this moment** still works for other cameras, but those
manual frames share the same 24-hour retention and daily embedding cap. The
Lynnwood live feed remains separate and is not included in this archive.
