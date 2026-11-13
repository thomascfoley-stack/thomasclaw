# HydraSpace

**Your AI that does things while you sleep. _Securely._**

A 24/7 personal AI assistant with 1000+ tools via **OAuth** and **sandboxed execution**. Built on the ideas behind OpenClaw, rebuilt from scratch for security. Talks to you on the web or Telegram, remembers what matters, and handles recurring work on autopilot.

> 🚀 **Self-host on Vercel** - one command, ~2 minutes. See below.

[Demo Video](https://x.com/sarahfim/status/2022518658048888916)
[Open Source Launch Video](https://x.com/sarahfim/status/2053989393036145121)


---

## ⚡ Deploy your own in seconds


Click here to use the Vercel Template:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FComposioHQ%2Ftrustclaw&project-name=trustclaw&repository-name=trustclaw&env=BETTER_AUTH_SECRET,CRON_SECRET,ENCRYPTION_KEY&envDescription=Generate%20each%20with%3A%20openssl%20rand%20-base64%2032&envLink=https%3A%2F%2Fgithub.com%2FComposioHQ%2Ftrustclaw%23environment-variables&products=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%2C%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D&skippable-integrations=1)


### Or use the CLI

```bash
npx @composio/trustclaw deploy
```

That's it. The CLI handles the entire flow.

**Prerequisites:**

- A [Vercel account](https://vercel.com) (`npx vercel login` once)
- A [GitHub account](https://github.com) (`gh auth login` once)
- A free [Composio API key](https://dashboard.composio.dev/login?next=%2F~%2Fproject%2Fsettings%2Fapi-keys&flow=developer) (install the cli `curl -fsSL https://composio.dev/install | bash`)

Chat defaults to the **free house model** (`house/kimi-k3`, owner-funded via `MOONSHOT_API_KEY` or `OPENROUTER_API_KEY`) - users chat immediately with no key, and can bring their own Anthropic key for the Claude models. Embeddings and image generation route through Vercel AI Gateway.

---

## ✨ Why HydraSpace

| | |
|---|---|
| 🔐 **OAuth Only** | Connects through OAuth. No passwords stored or shared. |
| ⚡ **Zero Setup** | Sign up, chat, done. No API keys or config files. |
| 💤 **Works While You Sleep** | Schedule tasks and let your agent handle them on autopilot. |
| ☁️ **Sandboxed Execution** | Every action runs in an isolated cloud environment that's gone when the task is done. |

### What it can do

- Chat with Claude in a Next.js dashboard or via a Telegram bot
- Long-term memory and knowledge (uploads, links, connected apps) stored in [HydraDB](https://hydradb.com), the context memory graph layer; Postgres holds the operational data
- 3-layer context management (pruning, memory flush, summarization compaction) so conversations can run indefinitely
- 1000+ Composio tool integrations (Gmail, GitHub, Slack, Notion, Linear, Calendar, Drive, Stripe, HubSpot, …) gated by the user's connected accounts
- Cron-scheduled agent runs for recurring tasks
- Username/password login via Better Auth

---

## 🛡 Security model

HydraSpace is a deliberate response to the security problems with running AI agents locally:

| | HydraSpace | Vanilla local agents |
|---|---|---|
| **Setup** | Seconds | Hours of config |
| **Credentials** | Encrypted, managed by Composio | Plaintext in local config |
| **Code Execution** | Remote sandbox | On your local machine |
| **Integrations** | OAuth, 1000+ apps | Manual API key setup per app |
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
                    │ Postgres  Redis  AI Gateway  Composio    │
                    │ (pgvector)      (LLM + emb.)             │
                    └──────────────────────────────────────────┘
```

### Tech stack

- [Next.js 15](https://nextjs.org) (App Router) + React 19
- [tRPC](https://trpc.io) for all backend logic
- [Better Auth](https://www.better-auth.com/) (username/password)
- [Prisma](https://prisma.io) + Postgres + [pgvector](https://github.com/pgvector/pgvector)
- [Vercel AI SDK](https://sdk.vercel.ai) + AI Gateway (LLM + embeddings)
- [Composio SDK](https://composio.dev) for tool integrations
- [Tailwind CSS](https://tailwindcss.com) + [shadcn/ui](https://ui.shadcn.com)
- Redis (resumable streams, optional)

---

## ⚠️ Before deploying to production

### Heads-up about the Vercel free (Hobby) plan

HydraSpace runs fine on the free Hobby plan, but Vercel applies two limits that affect the agent:

- **Cron jobs can only run once per day**, and even then they fire anywhere within a 60-minute window of the scheduled hour. Any cron expression more frequent than daily (e.g. hourly, every-30-min) **fails at deploy time** on Hobby. The CLI auto-adjusts `vercel.json` to a daily schedule when it detects you're on Hobby.
- **Functions are capped at 300s (5 min)** - long-running agent turns may time out.

To get **per-minute cron precision** and **up to 800s (~13 min) per function**, upgrade to [Vercel Pro](https://vercel.com/pricing) and re-run the CLI (or manually flip `vercel.json` back to `* * * * *` + bump `maxDuration`).

### No rate-limiting or billing out of the box

HydraSpace ships **without** rate limiting, per-user usage caps, or billing logic. If you put a HydraSpace instance on the public internet for strangers to sign up to, **any user can drain your Composio + AI Gateway credits indefinitely**. Before opening signups to anyone but yourself / a trusted handful of people, add at least:

- A rate limiter on the chat + cron endpoints (e.g. [Upstash Rate Limit](https://upstash.com/docs/oss/sdks/ts/ratelimit/overview), [Vercel WAF Rate Limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting))
- A monthly per-user message / tool-call cap enforced server-side
- Billing or invite-only signup if you want to recoup costs

---

## 🧰 Manual setup (local dev)

If you'd rather skip the deploy CLI and run HydraSpace locally:

```bash
pnpm install
cp .env.example .env       # fill in DATABASE_URL, BETTER_AUTH_SECRET (Composio keys are set per-user in Settings)
pnpm prisma db push        # apply schema (Postgres + pgvector required)
pnpm dev                   # http://localhost:3000
```

For local AI Gateway access, run `vercel link && vercel env pull` to get a short-lived OIDC token, or set `AI_GATEWAY_API_KEY` manually.

For Telegram, point your bot's webhook at `<NEXT_PUBLIC_APP_URL>/api/telegram-webhook` with `TELEGRAM_WEBHOOK_SECRET` as the secret token.

### Required env vars

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres + pgvector connection string |
| `BETTER_AUTH_SECRET` | Session signing key (32+ random bytes) |
| `CRON_SECRET` | Auth for `/api/cron/*` routes (auto-injected on Vercel) |
| `MOONSHOT_API_KEY` _(recommended)_ | Powers the default free house model (`house/kimi-k3`) and the other Kimi house models, billed to you |
| `OPENROUTER_API_KEY` _(optional)_ | Fallback that serves ALL house models when a native key is missing |
| `DEEPSEEK_API_KEY` _(optional)_ | Native key for the DeepSeek house models |
| `ENCRYPTION_KEY` _(optional)_ | Encrypts per-user Composio keys at rest (32 bytes, hex/base64). Plaintext when unset - set it in any shared deploy |
| `REDIS_URL` _(optional)_ | Resumable streams + abort flags |
| `HYDRADB_API_KEY` _(recommended)_ | Turns on memory and knowledge. [HydraDB](https://hydradb.com) is the only memory store: memories, conversation summaries, uploaded files, links and connected-app content all live there, and the `hydra_search` / `hydra_relations` / `knowledge_*` tools appear. **Without it, memory is off.** Needs `HYDRADB_DATABASE` too |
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
| `TELEGRAM_BOT_TOKEN` _(optional)_ | Telegram bot |
| `TELEGRAM_BOT_USERNAME` _(optional)_ | Telegram bot |
| `TELEGRAM_WEBHOOK_SECRET` _(optional)_ | Telegram webhook auth |

See [`.env.example`](./.env.example) for the full template.

---

## 🤝 Contributing

Bug reports, feature ideas, and PRs all welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, project layout, coding conventions, and the PR checklist.

For security issues, email [sarah@composio.dev](mailto:sarah@composio.dev) directly - please don't open a public issue.

## 📝 License

MIT - see [LICENSE](./LICENSE).

Built on top of [Composio](https://composio.dev). Inspired by [OpenClaw](https://github.com/openclaw/openclaw), rebuilt for security.
