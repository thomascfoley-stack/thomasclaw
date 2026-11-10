import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  server: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),

    // Better Auth
    BETTER_AUTH_SECRET: z.string(),

    // Secret-at-rest encryption for per-user Composio keys (AES-256-GCM).
    // 32 bytes, hex or base64. Optional: when unset, keys are stored as
    // plaintext (fine for local dev); set it in any shared/cloud deploy.
    // Generate with: openssl rand -base64 32
    ENCRYPTION_KEY: z.string().optional(),

    // Telegram bot (optional - Telegram features disabled when missing)
    TELEGRAM_BOT_TOKEN: z.string().optional(),
    TELEGRAM_BOT_USERNAME: z.string().optional(),
    TELEGRAM_WEBHOOK_SECRET: z.string().optional(),

    // Database
    DATABASE_URL: z.string().url(),

    // Redis (optional - resumable streams disabled when missing; basic streaming still works)
    REDIS_URL: z.string().optional(),

    // Route long-running jobs (cron today; more later) to the standalone worker
    // queue instead of running them inline on Vercel. Requires REDIS_URL + a
    // running worker. Unset/"false" = inline execution (current behavior), so
    // prod is unchanged until the worker is deployed and this is set to "true".
    WORKER_QUEUE_ENABLED: z.enum(["true", "false"]).optional(),
    // The standalone worker re-syncs due Assistant sources and knowledge links
    // on this interval (minutes). Vercel Hobby crons run once a day, so this
    // timer is what makes hourly source kinds hourly. "0" turns it off.
    SOURCES_SWEEP_MINUTES: z.coerce.number().int().min(0).max(1440).optional(),
    ASSISTANT_BRIEF_ENABLED: z.enum(["true", "false"]).optional(),
    ASSISTANT_BRIEF_ALLOWED_EMAILS: z.string().optional(),
    // The Assistant's only write (Gmail reply drafts). Off by default so a
    // merge never enables a write; the owner turns it on explicitly.
    ASSISTANT_DRAFTS_ENABLED: z.enum(["true", "false"]).optional(),
    // The Send button on Assistant drafts (src/server/assistant/send/). Off
    // by default and needs the drafts gate too; the user previews the draft
    // and sends it once with a tap. The agent itself can never send.
    ASSISTANT_SENDS_ENABLED: z.enum(["true", "false"]).optional(),

    // WhatsApp Cloud API as an Assistant channel. Off unless "true", and even
    // then only senders in WHATSAPP_ALLOWED_NUMBERS (comma-separated, digits
    // with country code) are answered: Meta's Business terms bar general-
    // purpose AI assistants, so this is the owner's own number on the owner's
    // own Meta app. The app secret checks X-Hub-Signature-256; the verify
    // token answers Meta's webhook handshake.
    WHATSAPP_ENABLED: z.enum(["true", "false"]).optional(),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().min(16).optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().min(16).optional(),
    WHATSAPP_ALLOWED_NUMBERS: z.string().optional(),
    // The business number users message (digits), for the wa.me link button.
    WHATSAPP_BUSINESS_NUMBER: z.string().optional(),
    WHATSAPP_GRAPH_VERSION: z.string().optional(),

    // Expo push. Optional: needed only when "enhanced push security" is on for
    // the Expo project.
    EXPO_ACCESS_TOKEN: z.string().optional(),

    // QStash push scheduling (optional). When set, each cron job's next fire
    // is a precise QStash one-shot message instead of waiting for the daily
    // sweeper; the sweeper stays on as the self-healing backstop. Signing keys
    // authenticate inbound QStash deliveries. QSTASH_URL is the account's
    // regional endpoint (set by the Upstash integration); the default host
    // only serves eu-central-1 accounts.
    QSTASH_URL: z.string().url().optional(),
    QSTASH_TOKEN: z.string().optional(),
    QSTASH_CURRENT_SIGNING_KEY: z.string().optional(),
    QSTASH_NEXT_SIGNING_KEY: z.string().optional(),

    // Owner-funded keys for the "house" models (Kimi K2, DeepSeek) - free to
    // every user, billed to the owner. Each house model prefers its native key
    // (DeepSeek / Moonshot) and falls back to the shared OpenRouter key. All
    // optional; a house model is unavailable when it has neither.
    OPENROUTER_API_KEY: z.string().optional(),
    DEEPSEEK_API_KEY: z.string().optional(),
    MOONSHOT_API_KEY: z.string().optional(),

    // Company-paid model keys, used only for company members
    // (src/server/company/access.ts), never for anyone else. Claude presets
    // fall back to ANTHROPIC_API_KEY when the member has no key of their own
    // (a personal key always wins); the "company/..." slots (GPT, Gemini and
    // the small models) run on OPENAI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY,
    // else on OPENROUTER_API_KEY. All optional; a slot without a key is hidden.
    ANTHROPIC_API_KEY: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),

    // Owner-funded shared Smallest.ai (voice/TTS) key - every user gets spoken
    // replies without bringing their own. A per-user voice key still overrides it.
    SMALLEST_API_KEY: z.string().optional(),

    // Owner's PLATFORM Composio key for shared multi-tenant mode: users get
    // tools without bringing a key, each isolated under a namespaced Composio
    // user id ("trustclaw_<appUserId>") - see server/clients/composio.ts.
    // A per-user BYO key still overrides it. Optional: without it, BYO keys
    // are required (self-hosted mode).
    COMPOSIO_API_KEY: z.string().optional(),

    // Real-time voice (LiveKit). API key/secret mint room-join JWTs in the token
    // route. VOICE_WORKER_SHARED_SECRET authenticates the LiveKit Python worker
    // when it calls /api/voice-turn. All optional - voice is opt-in.
    LIVEKIT_API_KEY: z.string().optional(),
    LIVEKIT_API_SECRET: z.string().optional(),
    VOICE_WORKER_SHARED_SECRET: z.string().optional(),

    // HydraDB (optional). When BOTH the key and the database are set, the agent
    // gets its memory (HydraDB is the only memory store), the hydra_search /
    // hydra_relations tools, and knowledge ingestion. Without them memory is off. Base
    // URL and collection are optional overrides. See server/clients/hydradb.ts.
    HYDRADB_API_KEY: z.string().optional(),
    HYDRADB_DATABASE: z.string().optional(),
    HYDRADB_COLLECTION: z.string().optional(),
    HYDRADB_BASE_URL: z.string().url().optional(),

    // Cron auth. Required in production so unauthenticated callers can't hit
    // /api/cron/* endpoints. Vercel auto-injects this when crons are configured
    // in vercel.json; the trustclaw deploy CLI also generates one on first deploy.
    CRON_SECRET: z.string(),

    // Google social sign-in (optional). When both are set, a "Continue with
    // Google" button appears. Create an OAuth client in Google Cloud and add
    // the redirect URI <app-url>/api/auth/callback/google.
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),

    // Sign-up gate. Account creation is allowed if ANY of these match:
    //   ALLOWED_EMAIL_DOMAINS: comma-separated domains (no domain is allowed by
    //     default). Applies to BOTH Google and password sign-up.
    //   ALLOWED_EMAILS: comma-separated specific addresses ("anyone I tell you").
    //   SIGNUP_INVITE_CODE: a shared code that lets ANYONE sign up with the
    //     password form (sent as the x-invite-code header) regardless of email.
    ALLOWED_EMAIL_DOMAINS: z.string().optional(),
    ALLOWED_EMAILS: z.string().optional(),
    SIGNUP_INVITE_CODE: z.string().optional(),
    // Registration is OPEN to everyone by default. Set SIGNUP_RESTRICTED="true"
    // to re-gate sign-up behind the allowed domains / emails / invite code.
    SIGNUP_RESTRICTED: z.enum(["true", "false"]).optional(),

    // Competitor Deal Radar (docs/competitor-radar.md). All optional.
    // APIFY_TOKEN: Apify API token (Bearer). Without it Radar fails closed:
    //   scans skip with "not_configured" and the dashboard says so.
    // RADAR_APIFY_WEBHOOK_SECRET: shared secret Apify sends back in the
    //   X-Radar-Webhook-Secret header (openssl rand -hex 32). Without it, or
    //   when NEXT_PUBLIC_APP_URL is not public https, webhooks are off and
    //   Radar polls Apify from the tick instead.
    // RADAR_ALLOWED_EMAIL_DOMAINS / RADAR_ALLOWED_EMAILS: who may open Radar
    //   (csv; domains default to "hydradb.com"). A verified email is required.
    // GOOGLE_HOSTED_DOMAIN: Google `hd` hint, e.g. "hydradb.com".
    APIFY_TOKEN: z.string().optional(),
    RADAR_APIFY_WEBHOOK_SECRET: z.string().min(32).optional(),
    RADAR_ALLOWED_EMAIL_DOMAINS: z.string().optional(),
    RADAR_ALLOWED_EMAILS: z.string().optional(),
    GOOGLE_HOSTED_DOMAIN: z.string().optional(),

    // The HydraDB SDR (docs/sdr.md). SDR_ENABLED is the kill switch: off
    // unless exactly "true" (page, procedures, routes and runs all check it).
    // SDR_ALLOWED_EMAILS / SDR_ALLOWED_EMAIL_DOMAINS: who may open the command
    // center (csv, no default: nobody until one is set).
    SDR_ENABLED: z.enum(["true", "false"]).optional(),
    SDR_ALLOWED_EMAILS: z.string().optional(),
    SDR_ALLOWED_EMAIL_DOMAINS: z.string().optional(),

    // The company (src/server/company/access.ts): who counts as an employee
    // for the company brain and the company-paid model keys. Same rule as
    // Radar's gate: a verified email in COMPANY_EMAIL_DOMAINS (csv, defaults
    // to "hydradb.com") or COMPANY_ALLOWED_EMAILS (csv, e.g. contractors).
    // COMPANY_NAME names the company brain (default "HydraDB").
    COMPANY_EMAIL_DOMAINS: z.string().optional(),
    COMPANY_ALLOWED_EMAILS: z.string().optional(),
    COMPANY_NAME: z.string().optional(),

    // The MCP connector (src/server/mcp/): OAuth redirect URIs a client may
    // register besides claude.ai's callback and loopback addresses (csv of
    // exact https URLs, e.g. another MCP client's callback).
    MCP_OAUTH_REDIRECT_URIS: z.string().optional(),

    // Stricter auth controls (docs/competitor-radar.md section 6), optional:
    // AUTH_DOMAIN_LOCK="true" disables password sign-up, denies unverified
    //   users and checks Google's hd claim (ignored without ALLOWED_EMAIL_DOMAINS).
    // AUTH_SSO_ONLY="true" turns off password sign-in and sign-up when an SSO
    //   provider is configured.
    // SSO_VERCEL_CLIENT_ID / SSO_VERCEL_CLIENT_SECRET enable "Sign in with Vercel".
    AUTH_DOMAIN_LOCK: z.enum(["true", "false"]).optional(),
    AUTH_SSO_ONLY: z.enum(["true", "false"]).optional(),
    SSO_VERCEL_CLIENT_ID: z.string().optional(),
    SSO_VERCEL_CLIENT_SECRET: z.string().optional(),

    // Auto-injected by Vercel: this project's production domain (no scheme).
    // Server-to-server calls back into the app use it, because
    // NEXT_PUBLIC_APP_URL can name a different host (a legacy or custom one).
    VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  },
  client: {
    NEXT_PUBLIC_APP_URL: z.string().url(),
    // LiveKit project URL (wss://...). The browser needs it to join the room.
    NEXT_PUBLIC_LIVEKIT_URL: z.string().url().optional(),
  },
  runtimeEnv: {
    // Server
    NODE_ENV: process.env.NODE_ENV,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_BOT_USERNAME: process.env.TELEGRAM_BOT_USERNAME,
    TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    WORKER_QUEUE_ENABLED: process.env.WORKER_QUEUE_ENABLED,
    SOURCES_SWEEP_MINUTES: process.env.SOURCES_SWEEP_MINUTES,
    ASSISTANT_BRIEF_ENABLED: process.env.ASSISTANT_BRIEF_ENABLED,
    ASSISTANT_BRIEF_ALLOWED_EMAILS: process.env.ASSISTANT_BRIEF_ALLOWED_EMAILS,
    ASSISTANT_DRAFTS_ENABLED: process.env.ASSISTANT_DRAFTS_ENABLED,
    ASSISTANT_SENDS_ENABLED: process.env.ASSISTANT_SENDS_ENABLED,
    WHATSAPP_ENABLED: process.env.WHATSAPP_ENABLED,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: process.env.WHATSAPP_VERIFY_TOKEN,
    WHATSAPP_ALLOWED_NUMBERS: process.env.WHATSAPP_ALLOWED_NUMBERS,
    WHATSAPP_BUSINESS_NUMBER: process.env.WHATSAPP_BUSINESS_NUMBER,
    WHATSAPP_GRAPH_VERSION: process.env.WHATSAPP_GRAPH_VERSION,
    EXPO_ACCESS_TOKEN: process.env.EXPO_ACCESS_TOKEN,
    QSTASH_URL: process.env.QSTASH_URL,
    QSTASH_TOKEN: process.env.QSTASH_TOKEN,
    QSTASH_CURRENT_SIGNING_KEY: process.env.QSTASH_CURRENT_SIGNING_KEY,
    QSTASH_NEXT_SIGNING_KEY: process.env.QSTASH_NEXT_SIGNING_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    MOONSHOT_API_KEY: process.env.MOONSHOT_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    SMALLEST_API_KEY: process.env.SMALLEST_API_KEY,
    COMPOSIO_API_KEY: process.env.COMPOSIO_API_KEY,
    // `hydradb` is accepted as an alias: Vercel Secrets can't be renamed once
    // created, and the production key was saved under that name.
    HYDRADB_API_KEY: process.env.HYDRADB_API_KEY ?? process.env.hydradb,
    HYDRADB_DATABASE: process.env.HYDRADB_DATABASE,
    HYDRADB_COLLECTION: process.env.HYDRADB_COLLECTION,
    HYDRADB_BASE_URL: process.env.HYDRADB_BASE_URL,
    LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY,
    LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET,
    VOICE_WORKER_SHARED_SECRET: process.env.VOICE_WORKER_SHARED_SECRET,
    NEXT_PUBLIC_LIVEKIT_URL: process.env.NEXT_PUBLIC_LIVEKIT_URL,
    CRON_SECRET: process.env.CRON_SECRET,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    ALLOWED_EMAIL_DOMAINS: process.env.ALLOWED_EMAIL_DOMAINS,
    ALLOWED_EMAILS: process.env.ALLOWED_EMAILS,
    SIGNUP_INVITE_CODE: process.env.SIGNUP_INVITE_CODE,
    SIGNUP_RESTRICTED: process.env.SIGNUP_RESTRICTED,
    APIFY_TOKEN: process.env.APIFY_TOKEN,
    RADAR_APIFY_WEBHOOK_SECRET: process.env.RADAR_APIFY_WEBHOOK_SECRET,
    RADAR_ALLOWED_EMAIL_DOMAINS: process.env.RADAR_ALLOWED_EMAIL_DOMAINS,
    RADAR_ALLOWED_EMAILS: process.env.RADAR_ALLOWED_EMAILS,
    COMPANY_EMAIL_DOMAINS: process.env.COMPANY_EMAIL_DOMAINS,
    COMPANY_ALLOWED_EMAILS: process.env.COMPANY_ALLOWED_EMAILS,
    COMPANY_NAME: process.env.COMPANY_NAME,
    MCP_OAUTH_REDIRECT_URIS: process.env.MCP_OAUTH_REDIRECT_URIS,
    GOOGLE_HOSTED_DOMAIN: process.env.GOOGLE_HOSTED_DOMAIN,
    SDR_ENABLED: process.env.SDR_ENABLED,
    SDR_ALLOWED_EMAILS: process.env.SDR_ALLOWED_EMAILS,
    SDR_ALLOWED_EMAIL_DOMAINS: process.env.SDR_ALLOWED_EMAIL_DOMAINS,
    AUTH_DOMAIN_LOCK: process.env.AUTH_DOMAIN_LOCK,
    AUTH_SSO_ONLY: process.env.AUTH_SSO_ONLY,
    SSO_VERCEL_CLIENT_ID: process.env.SSO_VERCEL_CLIENT_ID,
    SSO_VERCEL_CLIENT_SECRET: process.env.SSO_VERCEL_CLIENT_SECRET,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,

    // Client URL resolution:
    //  - dev: derive from PORT so `PORT=3001 pnpm dev` just works
    //  - prod with explicit override: use NEXT_PUBLIC_APP_URL
    //  - on Vercel: fall back to the auto-injected canonical URL so self-hosters
    //    don't need to set anything (VERCEL_PROJECT_PRODUCTION_URL is the
    //    stable production domain; VERCEL_URL is the per-deployment URL)
    NEXT_PUBLIC_APP_URL:
      process.env.NODE_ENV === "development"
        ? `http://localhost:${process.env.PORT ?? "3000"}`
        : (process.env.NEXT_PUBLIC_APP_URL ??
          (process.env.VERCEL_PROJECT_PRODUCTION_URL
            ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
            : process.env.VERCEL_URL
              ? `https://${process.env.VERCEL_URL}`
              : // The Vercel fallbacks above aren't inlined into the browser
                // bundle, so a deploy without NEXT_PUBLIC_APP_URL (a preview)
                // failed client validation and the chat page crashed.
                typeof window !== "undefined"
                ? window.location.origin
                : undefined)),
  },
  // SKIP_ENV_VALIDATION is for local lint/typecheck without a full .env.
  // Never honour it in production - security-critical secrets like
  // CRON_SECRET and BETTER_AUTH_SECRET must always be present at runtime.
  skipValidation:
    !!process.env.SKIP_ENV_VALIDATION && process.env.NODE_ENV !== "production",
  emptyStringAsUndefined: true,
});
