# Cloudflare migration

Only `main` is used. Render is retained as backup. No custom domain or DNS route is required. Worker observability is disabled.

Deploy with `npm run cf:deploy`. Validate the returned `workers.dev` root URL first. The root route returns service status instead of 404, and `/health` is also available.

The Node and Worker entrypoints share `bot.cjs`. The role, food links and stored memory are retained. The Worker accepts Telegram updates only on `/webhook`. A SQLite-backed Durable Object per chat serializes updates, stores memory and suppresses already completed update IDs.

Required Secret: `BOT_TOKEN` only. `WEBHOOK_SECRET` is optional; if omitted, the Worker derives a SHA-256 webhook secret internally from `BOT_TOKEN` and never exposes it. `CHAT_API_PRIMARY` points to the anonymous Kilo Gateway. Only tested `:free` models are selected and no authorization header is sent. The old IM/Render/Supabase routes are no longer called by default. Configure an optional `CHAT_API_FALLBACK` only for a separately verified free endpoint.

After `BOT_TOKEN` is stored as a Worker Secret, open `/setup` once. The Worker calls Telegram `setWebhook` itself and points Telegram to its own `/webhook` endpoint using the derived/explicit webhook secret. No manual Telegram webhook API call is needed.

`npm run cf:test` uses mock Telegram/model services and sends no real messages.

Do not delete the Render service until the Cloudflare root URL reports `configured: true`, `/setup` returns `telegram: configured`, and one real authorized bot exchange succeeds.
