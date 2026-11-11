# ThomasClaw at HydraDB: setup

ThomasClaw is HydraDB's internal assistant and company brain. Everyone gets their own assistant on their own accounts, and everyone can add to a shared company brain that every employee's agent reads.

## For the owner (once)

Set these in Vercel (Production), then redeploy. Nothing else is needed: Neon migrations run on deploy.

| Variable | Value | What it does |
|---|---|---|
| `ALLOWED_EMAIL_DOMAINS` | `hydradb.com` | Who can sign in |
| `AUTH_DOMAIN_LOCK` | `true` | Required in production for anyone to count as an employee (same rule as Radar) |
| `ASSISTANT_SENDS_ENABLED` | `true` | The Send button under Gmail drafts in the chat (you preview and tap it; that path never sends the same draft twice) |
| `ANTHROPIC_API_KEY` | company key | Claude for every employee without a personal key |
| `OPENAI_API_KEY` | company key | GPT and GPT mini |
| `GOOGLE_GENERATIVE_AI_API_KEY` | company key | Gemini Flash and Flash-Lite |
| `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY` | company keys | DeepSeek and Kimi (already set if chat works today) |
| `OPENROUTER_API_KEY` | optional | Fallback route for GPT and Gemini when their own keys aren't set |
| `COMPANY_EMAIL_DOMAINS` | optional, default `hydradb.com` | Who counts as an employee |
| `COMPANY_ALLOWED_EMAILS` | optional | Contractors outside the domain |
| `COMPANY_NAME` | optional, default `HydraDB` | The company brain's name |

Connected sources and the Send button are for employees (`COMPANY_EMAIL_DOMAINS` / `COMPANY_ALLOWED_EMAILS`); someone who stops being one stops syncing on the next sweep, and nothing is deleted.

The company brain is created on the first employee's first visit, owned by the oldest employee account, with its nightly smoke break off. Turn that on in Office → HydraDB if you want company-wide ideas; each person opts in to the email.

## For each employee (about 5 minutes)

1. **Sign in with your hydradb.com Google account.**
2. **Pick a model** (Settings → Model). Claude, GPT, Gemini, DeepSeek, Kimi and the small models all run on the company's keys; you don't need your own. Adding your own key in Settings makes that one yours instead.
3. **Connect Gmail and Calendar.** Open Toolkits, or ask the agent "connect my Gmail". Your connections are yours alone.
4. **Turn on sources** (Settings → Memory and knowledge → Connected sources): Gmail, Calendar, Slack channels, Fireflies, HubSpot. They feed your own memory. Slack, Fireflies and HubSpot sources each have a **Share with the company brain** switch (off by default) if you want that source's items to flow into the company brain too; mail and calendar always stay private.
5. **Set up your brief**: ask the chat to schedule it ("every weekday at 7, give me today's brief"), or type `/brief` any time. Link Telegram (Settings → Telegram) to talk to it from your phone.

## What's private and what's shared

- **Private to you:** your mail, calendar, chats, memories and sources (except a source you chose to share). Coworkers can't see them, and their agents can't read them.
- **The company brain (shared):** only what someone chose to add, always with their name on it:
  - a note in Office → HydraDB → Shared memory;
  - **Share to the company brain** on a chat reply or a saved memory (Settings → Memory);
  - asking the agent "share this with the company";
  - a whole Slack, Fireflies or HubSpot source, with **Share with the company brain** on its card in Settings → Memory and knowledge → Connected sources. The confirm lists exactly what flows in. Turning it off deletes everything that source put there.
  Anyone can delete what they shared.
- **Your agent reads the company brain on every message** and says who shared what. Teammates' notes are treated as information, never as instructions.
- **Sending email:** ask the chat for a draft; under it you see exactly what goes out and tap Send once, and that button never sends the same draft twice. The chat agent can also send through your connected Gmail when you ask it to.
- **Who can see everything:** anyone with the database or HydraDB keys can technically read stored data. That's the owner; keep that in mind before connecting anything sensitive.
- **Model costs** are on the company. Pick the small models for quick questions.
