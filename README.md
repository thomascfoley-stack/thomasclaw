# Claw

**Your AI that does things while you sleep. _Securely._**

A 24/7 personal AI assistant with 500+ tools via **OAuth** and **sandboxed execution**. Built on the ideas behind OpenClaw, rebuilt from scratch for security. Talks to you on the web or Telegram, remembers what matters, and handles recurring work on autopilot.

Claw started as a copy of [TrustClaw](https://github.com/ComposioHQ/trustclaw) by Sarah Simionescu at Composio. Her [demo](https://x.com/sarahfim/status/2022518658048888916) and [launch](https://x.com/sarahfim/status/2053989393036145121) videos show that project.

---

## ⚡ Deploy your own

You need a [GitHub](https://github.com) and a [Vercel](https://vercel.com) account.

1. **Fork** this repository.
2. **Put your own name and contact** in `src/lib/operator.ts`. The header, the landing page and the privacy page show them as the person who runs the site. Read `src/app/privacy/page.tsx` too, and change what isn't true for yours.
3. **On Vercel's free (Hobby) plan**, change the schedule of `/api/cron/trustclaw` in `vercel.json` from `*/30 * * * *` to once a day, such as `0 14 * * *`. With the one it has, the deploy fails there. [Vercel Pro](https://vercel.com/pricing) can keep it ([more](#heads-up-about-the-vercel-free-hobby-plan)).
4. **Import your fork** in Vercel with the variables `BETTER_AUTH_SECRET`, `CRON_SECRET` and `ENCRYPTION_KEY`, each from its own `openssl rand -base64 32`. Then add a Postgres database to the project (Neon, under Storage), which sets `DATABASE_URL`, and deploy again: without one the build stops.
5. Open the site and make your account. Anybody else can make one too, until you set `SIGNUP_RESTRICTED` ([variables](#environment-variables)).

Tools like Gmail need a free [Composio API key](https://dashboard.composio.dev/login?next=%2F~%2Fproject%2Fsettings%2Fapi-keys&flow=developer), which each user adds in Settings.

**Everyone brings their own AI key** - Claude, ChatGPT, Gemini, Kimi or DeepSeek, added at setup or in Settings. Nothing a user does runs on the deployment's own keys: chat, the nightly job, pictures (their OpenAI key) and reading aloud (their Smallest.ai key) all use theirs.

---

## ✨ Why Claw

| | |
|---|---|
| 🔐 **OAuth Only** | Connects through OAuth. No passwords stored or shared. |
| ⚡ **Little to set up** | Sign up, add your own AI key, chat. Memory works from the start. |
| 💤 **Works While You Sleep** | Schedule tasks and let your agent handle them on autopilot. |
| ☁&#xFE0F; **Sandboxed Execution** | Every action runs in an isolated cloud environment that's gone when the task is done. |

### What it can do

- Chat with Claude in a Next.js dashboard or via a Telegram bot
- Long-term memory and knowledge (notes, files, links) in the app's own Postgres, with nothing to set up. [HydraDB](https://hydradb.com) is optional (see [Memory](#memory))
- 3-layer context management (pruning, memory flush, summarization compaction) so conversations can run indefinitely
- 500+ Composio tool integrations (Gmail, GitHub, Slack, Notion, Linear, Calendar, Drive, Stripe, HubSpot, …) gated by the user's connected accounts
- Cron-scheduled agent runs for recurring tasks
- Username/password login via Better Auth

---

## 🛡 Security model

Claw is a deliberate response to the security problems with running AI agents locally:

| | Claw | Vanilla local agents |
|---|---|---|
| **Setup** | Minutes | Hours of config |
| **Credentials** | Encrypted, managed by Composio | Plaintext in local config |
| **Code Execution** | Remote sandbox | On your local machine |
| **Integrations** | OAuth, 500+ apps | Manual API key setup per app |
| **Skill Security** | Managed tool surface | Unvetted public registry |
| **Audit Trails** | Full action log | None |
| **Revocation** | One click | Find and delete config files |

The design choices:

- **No raw API keys handed to the agent** - Composio brokers OAuth for every tool
- **No code runs on your machine** - every tool call executes in an isolated remote environment
- **No long-lived shell access** - destructive prompt injection from a scraped email can't `rm -rf` your laptop because the agent doesn't have a shell on your laptop

---

## 🏗 Architecture

```
┌──────────────┐    ┌──────────────────────────────────────────┐
│  Web (Next)  │───▶│             Next.js App                  │
│   Telegram   │───▶│  ┌────────────────────────────────────┐  │
│     Cron     │───▶│  │  tRPC API + agent runtime          │  │
└──────────────┘    │  │  (prepareAgentRun → ToolLoopAgent) │  │
                    │  └─────────┬──────────────────────────┘  │
                    │            │                              │
                    │   ┌────────┼─────────┬──────────┐        │
                    │   ▼        ▼         ▼          ▼        │
                    │ Postgres  Redis   AI APIs   Composio     │
                    │ (+ memory)     (users' keys)             │
                    └──────────────────────────────────────────┘
```

### Tech stack

- [Next.js 15](https://nextjs.org) (App Router) + React 19
- [tRPC](https://trpc.io) for all backend logic
- [Better Auth](https://www.better-auth.com/) (username/password)
- [Prisma](https://prisma.io) + Postgres, which also searches memory. The first migration needs the [pgvector](https://github.com/pgvector/pgvector) extension to be available; nothing uses it any more
- [Vercel AI SDK](https://sdk.vercel.ai) with each user's own AI key
- [Composio SDK](https://composio.dev) for tool integrations
- [Tailwind CSS](https://tailwindcss.com) + [shadcn/ui](https://ui.shadcn.com)
- Redis (resumable streams, optional)

---

## ⚠&#xFE0F; Before deploying to production

### Heads-up about the Vercel free (Hobby) plan

Claw runs fine on the free Hobby plan, but Vercel applies two limits that affect the agent:

- **Cron jobs can only run once per day.** `vercel.json` checks for due tasks every 30 minutes, which needs [Vercel Pro](https://vercel.com/pricing): on Hobby the deploy **fails** until you set that schedule back to a daily one.
- **Functions are capped at 300s (5 min)** - long-running agent turns may time out.

To get **per-minute cron precision** and **up to 800s (~13 min) per function**, upgrade to [Vercel Pro](https://vercel.com/pricing), set the schedule in `vercel.json` to `* * * * *` and raise `maxDuration`.

### No rate-limiting or billing out of the box

Claw ships **without** rate limiting, per-user usage caps, or billing logic. If you put a Claw instance on the public internet for strangers to sign up to, **any user can drain your shared Composio credits (if you set `COMPOSIO_API_KEY`) and your hosting budget**; AI usage is on their own keys. Before opening signups to anyone but yourself / a trusted handful of people, add at least:

- A rate limiter on the chat + cron endpoints (e.g. [Upstash Rate Limit](https://upstash.com/docs/oss/sdks/ts/ratelimit/overview), [Vercel WAF Rate Limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting))
- A monthly per-user message / tool-call cap enforced server-side
- Billing or invite-only signup if you want to recoup costs

---

## 🧰 Manual setup (local dev)

To run Claw locally:

```bash
git clone https://github.com/thomascfoley-stack/thomasclaw && cd thomasclaw
pnpm install
cp .env.example .env         # fill in DATABASE_URL, BETTER_AUTH_SECRET, CRON_SECRET (Composio keys are set per-user in Settings)
pnpm prisma migrate deploy   # create the tables (not `db push`: search needs functions that only the migrations add)
pnpm prisma generate         # create the database client the code imports
pnpm dev                     # http://localhost:3000
```

For Telegram, point your bot's webhook at `<NEXT_PUBLIC_APP_URL>/api/telegram-webhook` with `TELEGRAM_WEBHOOK_SECRET` as the secret token.

### Memory

Memory needs nothing but the database. What people and their agents save, the text of their files and links, and the search over it are all in Postgres, with no other service and no extra keys. Each person can keep 10 MB, and `MEMORY_SITE_LIMIT_MB` limits what everybody's memory may take together, so that it never crowds out the chats.

[HydraDB](https://hydradb.com) adds search by meaning. A person can connect their own in Settings, or you can set `HYDRADB_API_KEY` and `HYDRADB_DATABASE` to keep everybody's memory there instead.

### Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (with the pgvector extension available) |
| `BETTER_AUTH_SECRET` | Session signing key (32+ random bytes) |
| `CRON_SECRET` | Auth for `/api/cron/*` routes (auto-injected on Vercel) |
| `MOONSHOT_API_KEY` _(optional)_ | Only for the Radar and SDR judges, which run for your own team. No user's chat uses it |
| `OPENROUTER_API_KEY` _(optional)_ | Fallback for the judges and the company models when a native key is missing |
| `DEEPSEEK_API_KEY` _(optional)_ | Backup judge, same as above |
| `ENCRYPTION_KEY` _(optional)_ | Encrypts per-user Composio keys at rest (32 bytes, hex/base64). Plaintext when unset - set it in any shared deploy |
| `REDIS_URL` _(optional)_ | Resumable streams + abort flags |
| `MEMORY_SITE_LIMIT_MB` _(optional)_ | How much of the database everybody's memory together may take, in MB (default 250). Over it, new files and links are refused; single memories still save for another 75 MB, and chats always do |
| `HYDRADB_API_KEY` _(optional)_ | Keeps everybody's memory, files and links in your [HydraDB](https://hydradb.com) instead of Postgres, and turns on what needs its graph: the Lab, connected sources and the graphs of shared spaces. Needs `HYDRADB_DATABASE` too |
| `HYDRADB_DATABASE` _(optional)_ | HydraDB database (workspace) the agent reads and writes |
| `HYDRADB_COLLECTION` _(optional)_ | Prefix for the per-user collections (`<prefix>_<instanceId>`), e.g. to separate prod and staging in one database |
| `HYDRADB_BASE_URL` _(optional)_ | Override the HydraDB API host (default `https://api.hydradb.com`) |
| `SIGNUP_RESTRICTED` _(optional)_ | `true` gates account creation to `ALLOWED_EMAIL_DOMAINS` / `ALLOWED_EMAILS` / `SIGNUP_INVITE_CODE`. Registration is open otherwise |
| `ALLOWED_EMAIL_DOMAINS` _(optional)_ | Comma-separated domains. When set, **sign-in** (every session: password, username, Google, Vercel) and sign-up are limited to these domains plus `ALLOWED_EMAILS`; with `SIGNUP_RESTRICTED=true` it is also the sign-up allow-list. Unset = no domain gate (unchanged behaviour). Existing off-domain sessions are not ended - purge them when turning it on |
| `ALLOWED_EMAILS` _(optional)_ | Comma-separated exact addresses allowed in addition to `ALLOWED_EMAIL_DOMAINS` |
| `GOOGLE_HOSTED_DOMAIN` _(optional)_ | Google `hd` account-chooser hint, e.g. `hydradb.com` (a hint only; `AUTH_DOMAIN_LOCK` does the real check) |
| `AUTH_DOMAIN_LOCK` _(optional)_ | `true` (needs `ALLOWED_EMAIL_DOMAINS`): no password sign-up, unverified users can't sign in, no SSO linking onto unverified password accounts, and Google accounts count as verified only with a Workspace `hd` in the allowed domains. Required in production for Competitor Radar |
| `AUTH_SSO_ONLY` _(optional)_ | `true` turns off password sign-in and sign-up (ignored unless Google or Vercel sign-in is configured) |
| `SSO_VERCEL_CLIENT_ID` / `SSO_VERCEL_CLIENT_SECRET` _(optional)_ | Enable "Continue with Vercel" (redirect URI `/api/auth/callback/vercel`) |
| `APIFY_TOKEN` _(optional)_ | Turns on Competitor Radar scans (`/dashboard/radar`); Radar fails closed without it. Scheduled scans run once a day in the morning (7am PDT / 6am PST) on the scan days picked in Radar Settings (default Mon/Wed/Fri); "Run scan now" works any day |
| `RADAR_APIFY_WEBHOOK_SECRET` _(optional)_ | 32+ char secret for Apify run webhooks; without it Radar polls runs instead |
| `RADAR_ALLOWED_EMAIL_DOMAINS` _(optional)_ | Domains whose **verified** users may open Radar (default `hydradb.com`) |
| `RADAR_ALLOWED_EMAILS` _(optional)_ | Exact addresses that may open Radar (still need a verified email) |
| `TELEGRAM_BOT_TOKEN` _(optional)_ | Telegram bot. The bot is off until all three `TELEGRAM_` variables are set |
| `TELEGRAM_BOT_USERNAME` _(optional)_ | Telegram bot |
| `TELEGRAM_WEBHOOK_SECRET` _(optional)_ | Telegram webhook auth |

See [`.env.example`](./.env.example) for the full template.

---

## 🤝 Contributing

Bug reports, feature ideas, and PRs all welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, project layout, coding conventions, and the PR checklist.

Found a security problem? Open an [issue](https://github.com/thomascfoley-stack/thomasclaw/issues) that says only that you found one, without any details, and ask for a private contact.

## 📝 License

MIT - see [LICENSE](./LICENSE).

Based on [TrustClaw](https://github.com/ComposioHQ/trustclaw) by Sarah Simionescu and Composio. Built on top of [Composio](https://composio.dev). Inspired by [OpenClaw](https://github.com/openclaw/openclaw), rebuilt for security.
