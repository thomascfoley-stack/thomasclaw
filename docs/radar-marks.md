# Radar account marks

2026-10-28. A mark is a permanent, team-wide decision about a Radar account:
the team already handled it, so it should never come back.

| Mark | Meaning |
|------|---------|
| In CRM (`in_crm`) | Already in HubSpot or another CRM |
| Acted on (`acted_on`) | Reached out or handled already |
| Customer (`customer`) | Already a customer |
| Not a fit (`not_a_fit`) | Never worth pursuing |

## What a mark does

- The account leaves the queue, the brief, the activity feed, the summary
  counts, escalations, CEO-lead posts and the Slack signal digest, and stays
  out on new activity (unlike "Done", which lifts on new activity).
- Unposted signals of the account are claimed `skipped:marked` when it is
  marked, so they never post later, even after the mark is cleared.
- A marked account never opens a CEO lead, so it never costs an Apify dig.
- Signals keep being ingested and tiered. The account sheet (from a Slack
  link or the Marked list) still shows its full timeline and the mark.
- Clearing the mark returns the account with its history and resets any
  "done" or snooze state.
- Excluded companies (competitors, HydraDB, investors) can't be marked.

## Storage

`radar_company.markedAs`, `markedAt`, `markedByEmail`, `markNote`,
`markSource` (`manual` | `bulk` | `crm_match` | `agent`) and `crmRef`
(`hubspot:<id>` for HubSpot matches). Every mark and clear writes a note
action to the account's history, and the company's HydraDB document says it
is marked, so the agent knows.

## Ways to mark

- **One account:** "Mark as…" in the account sheet.
- **Many accounts:** "Mark accounts" next to the queue filters, with three
  sources: the current queue (checkboxes), a pasted CRM export (names,
  domains or LinkedIn company URLs, previewed before marking), or HubSpot
  (`server/radar/crm-match.ts`: searches the user's own connected HubSpot by
  name and domain for up to 150 open accounts with the newest activity, read
  only, then marks the confirmed matches "In CRM" with the record id).
- **Chat:** the agent's `radar_mark_account` tool (not in incognito); it marks
  only accounts the user named or confirmed, and `clear` brings one back.
- **Review and clear:** the "Marked" sheet next to the queue filters.
