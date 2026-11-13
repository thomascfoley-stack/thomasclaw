# Swarm runner

Runs many agent sessions (Codex, Claude Code, or a mix) on one HydraDB
context graph. HydraDB is the only store: there is no Postgres in this path.

```bash
pnpm swarm --items items.txt --topic "agent memory products" --harness codex --concurrency 10
```

It needs `HYDRADB_API_KEY` and `HYDRADB_DATABASE` in the environment, or in a
file passed with `--env-file`. Codex and Claude Code run with whatever login
or API key the machine already has (`codex` and `claude` on the `PATH`).

## How it works

- **One collection for every run.** Findings go to `ultra_agent`, in the
  database the HydraDB key points to, so each run builds on the ones before
  it. Run and session bookkeeping goes to `ultra_agent_ops` and never shows
  up in the graph. A finding's id is `f_<run>_<session>_p<pass>`; the app's
  graph page (`/dashboard/graph?scope=ultra`) uses it to filter by run,
  session and date.
- **One coordinator hands out the work.** No two sessions compete for an
  item. HydraDB's create-if-absent is not atomic while a write is still
  indexing, so the runner never relies on sessions claiming work themselves.
- **Every session is briefed from the graph** before it starts: a search of
  the collection for what other sessions, in this run and earlier ones,
  recorded about its item.
  Findings take roughly 20 to 90 seconds to become searchable, so sessions
  that start in the first wave see nothing; later ones see earlier work.
- **`--connect`** adds a second pass in which each session reads what the
  others found and records the connections it sees.
- **Resume.** Each session's node is written once, when it settles. Re-run
  with the same `--run` and `--items` and sessions already `done` are
  skipped.
- **Isolation.** Each session runs in its own empty temp directory. Codex
  runs with `--sandbox read-only --ephemeral`; Claude Code with one turn.
- **Rate limits.** HydraDB writes retry on 429 and 5xx with backoff. Every
  write is an upsert by id, so a retry lands the same state.

## Options

| Option | Meaning |
| --- | --- |
| `--items <file or a,b,c>` | One item per line (or comma-separated). One session per item. |
| `--topic "<text>"` | What the swarm is researching. |
| `--task "<text>"` | The prompt for one item; `{item}` and `{topic}` are filled in. |
| `--harness codex\|claude\|mix\|stub` | `mix` alternates Codex and Claude Code. `stub` spends no tokens and is for load-testing the store. |
| `--concurrency <n>` | Sessions at once. Default 10, maximum 100. |
| `--model <id>` | Passed to the harness. |
| `--connect` | Run the second pass. |
| `--run <id>` | Name the run, or resume one. Letters, digits and hyphens. |
| `--collection <name>` | Findings collection. Default `ultra_agent`. |
| `--env-file <path>` | File with the HydraDB key and database. |
| `--out <file>` | Where to write the JSON report. |
| `--no-synthesis` | Skip the closing answer written from the graph. |

The report lists sessions succeeded and failed, how many were briefed from
other sessions, indexing time, HydraDB request counts by status, and the
graph: relations, entities, hubs, and entities shared by two or more items.
