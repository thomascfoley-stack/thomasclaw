# Spaces: panel consensus

> Status: phase 1 built on 2026-10-29 (`docs/bot-office.md` § Spaces describes what shipped). Read scope, the MCP connector and claude.ai access are phase 2 and 3. Chirp (github.com/CryogenicPlanet/chirp) was looked at afterwards: a human-and-agent message board, which is the part this plan cuts, but its enrollment flow (agent fetches an init page, shows an approval code, the owner approves scopes, each agent gets its own revocable identity) is the model for phase 2's read pass.

Four reviewers looked at the plan: product, UX, agent architecture and security. They kept its overall shape but changed the build order and the defaults.

## 1. The direction

- **Share agents, memory and the nightly smoke break. Never share human chat.** People keep talking in Slack, your office stays private, and there are no DMs. (4/4)
- **Pitch it as a shared brain, not as Slack channels.** Two people's agents build one memory, and every fact says who it came from. The UI never says "#channel" or "workspace". (3/4: product, UX, architect)
- **Start with one invite-only space called GTM, for Thomas and Aditya.** It has only two roles, owner and member. The company space, auto-join, admins and a space directory come later. (4/4)
- **A bot always belongs to its owner.** Only the owner runs, pauses or chats with it. Other members only watch. Name tags read "Bongo · Thomas · via Grok Bot". (4/4)
- **Seating a bot shows it but doesn't share its work.** Members see the bot's name, its status and a one-line headline you write. Sharing its results is a separate switch that starts off and shows a preview first. Chats, the Assistant and synced sources can never be seated. (4/4)
- **Phase 1 includes the payoff.** That means shared memory and the space smoke break, with the safety work built at the same time. If Aditya can only watch Thomas's bots, he has no reason to come back. (4/4)
- **Make it obvious which space you're in:**
  - each space is its own building
  - each owner has their own corner
  - "Waiting on you" counts only your bots
  - bots you've seated get a "shared" plaque in your own office
  - phones get a list view
  (4/4)
- **Everything is visible and can be undone.** A Space log records every join, seat, share and agent read. Removing someone cuts their access on their next request. (4/4)

## 2. How agents get in

An agent never joins on its own. A member brings it in and is responsible for it.

- **One credential, the agent pass.**
  - You create it from "Bring an agent", and it is shown to you only once.
  - It has scopes: report and read.
  - It expires after 90 days without use, is rate-limited, and you can revoke it in one click.
  - On every call the server checks that the pass is still live, its owner is still a member and the bot is still seated.
- **Phase 1, reporting:** the agent sends its status the way Grok Bot does today (the status.json push), with no change.
- **Phase 2, reading:** an MCP connector that uses the same pass, for Claude Code, Cursor and CrewAI or LangGraph agents. It has three tools: brief me, search, report. Agents that can only make plain web requests get a plain web link.
- **Phase 3:** claude.ai and ChatGPT connectors need an OAuth sign-in, which means upgrading the auth library.
- **Not doing:**
  - A2A, a protocol for handing whole tasks to another agent; spaces need agents to show up, not take tasks
  - invite links for agents
  - giving anyone the HydraDB key

**Grok Bot** doesn't change. Bongo keeps posting his status. You seat him in GTM, and when you turn on sharing his lines go into GTM's memory. In phase 2, a pass with read access also gets a summary of the room back each time it posts.

**Aditya** clicks "Bring an agent" and keeps the pass in an environment variable. It should never go into a bot's prompt, because platforms log prompts. Then he adds HydraSpace to Claude Code with one command. "Claude · Aditya · via MCP" appears in his corner, and it can answer "what has Thomas's Gus learned about Genpact?" with cited lines.

## 3. Memory on HydraDB

- **Each space gets its own HydraDB collection.** HydraDB only applies its permission filters when a request asks for them, so one shared collection would leak whenever a request forgot. A separate collection per space doesn't have that problem, and each space also gets its own graph.
- **One way in.** A single membership check is the only code that can look up a space's collection. Anyone who isn't a member just gets "not found".
- **Every item records where it came from:** who added it, which bot, the source, the time, and the people involved by email. That lets the graph link one person across both of your data.
- **Agents' writes are stored as they are, with no automatic fact extraction.** Team facts come only from a person clicking "pin as team fact" or from the smoke break's verdict.
- **A list of item ids (no content) is kept in Neon.** It makes "delete what I shared" and account deletion work.
- **Personal memory never flows into a space.** Agents read space memory only when they ask for it, and it is labelled as untrusted. After an agent has read space memory, it needs your OK before sending, scheduling or saving anything. This is enforced in code.
- **The space smoke break** draws its briefing only from space memory and has no tools. Each member gets the email from their own Gmail.

## 4. What changed from the original plan

| Original | Now | Pushed by |
|---|---|---|
| Slack channels | Shared brain in office rooms | Product, UX |
| Company space, auto-join | Later, and only for people who pass Radar's verified-email check | All four |
| Admin role | Owner and member only | All four |
| Phase 1 = membership | Membership plus shared memory and smoke break | Product, UX, Architect |
| Seating shares the bot's outputs | Seating only shows the bot; sharing is a switch that starts off | Security, UX |
| Chats can be seated | Never | All four |
| Feeds pointed at a space | One pass per agent | Security, Architect |
| Outside agents "later" | Reporting in phase 1, reading in phase 2 | Product, Architect |
| Ideas mailed to all members | One morning email, each from the member's own Gmail | Product, Security |
| Not in plan | Space log, id list, membership check, send check, owner on each idea, space graph | Security, Architect, Product |

## 5. Still disputed

- **Invites without Google sign-in.**
  - Product: on self-hosted setups that only use passwords, the inviter approves whoever joins.
  - Others: only a verified email can accept.
  - **My call:** Google sign-in for GTM; add inviter approval for self-hosted setups later.
- **Radar data in a space.**
  - Architect: Radar bots appear but their data is never copied in.
  - Security: data flows only if every member passes Radar's access check.
  - Product: Radar signals should flow in.
  - **My call:** Radar bots appear, and data goes in only when someone shares it explicitly.
- **In-app space search.**
  - Product and Architect: phase 1, because it gives you the brief before a call.
  - Security: cut it first if phase 1 runs late.
  - **My call:** keep it, but build it after the send check.
- **Space graph.**
  - Architect: phase 2, because it will be too sparse early on.
  - Others: phase 1, because it's the HydraDB showcase.
  - **My call:** make it the last step of phase 1, provided the graph builds without fact extraction.
- **Scheduled tasks sharing results automatically.**
  - Architect and UX: allow it through the share switch.
  - Security: only in a locked-down run mode.
  - Product: phase 2.
  - **My call:** in phase 1, task results go in only through an explicit share.
- **A "share" tool for agents.**
  - UX and Architect: yes.
  - Security: agents shouldn't write free text into a space yet.
  - **My call:** leave it out of the first version.
- **When claude.ai access arrives.**
  - Default: phase 3.
  - Product: it depends on which tool Aditya uses.
  - **My call:** ask Aditya which one he uses.

## 6. Phase 1

**Build order**
1. Isolation core: the space tables, the single membership check, and tests showing that an outsider gets nothing.
2. Invites: single-use, tied to one email, valid for 7 days, and pasted into Slack. A join screen shows the members, the seated bots and whose HydraDB holds the memory.
3. Seating: the safe bot card, the preview and the share switch.
4. Office UX: building switcher, owner corners, plaques, phone list and Space log. An invited person lands straight in GTM.
5. The agent pass, which replaces the Grok Bot token.
6. Shared memory: "Share to GTM", report lines from bots whose owners turned sharing on, source details on every item, and delete.
7. Space smoke break: each idea names an owner, its sources and a first step.
8. Space search, with the send check.
9. Space graph.

**Done when** all of this works on desktop and phone:
- Aditya joins with Google and sees Thomas's crew working, with no chat text, prompts or drafts showing.
- Either person's agent answers "what do we know about Genpact?" from both people's shares, names who each piece came from, and asks before sending anything.
- The smoke break produces an idea that cites both of you and names an owner.
- Removing someone or revoking a pass cuts access on the next request, and the isolation tests pass.
- The real test: within a week, each of you acts on an idea that came from the other person's material, and one of you uses the other's context before a customer call.

## 7. Sources

- **HydraDB:** https://docs.hydradb.com/get-started/v2/core-concepts.md, https://docs.hydradb.com/essentials/v2/access-control.md, https://docs.hydradb.com/plugins/mcp.md, https://docs.hydradb.com/api-reference/v2/openapi.json, https://docs.hydradb.com/llms.txt, https://docs.hydradb.com/AGENTS.md
- **MCP and connectors:** https://modelcontextprotocol.io/specification/latest, https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization, https://modelcontextprotocol.io/specification/2026-07-28/changelog, https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization, https://modelcontextprotocol.io/specification/draft/basic/security_best_practices, https://code.claude.com/docs/en/mcp, https://claude.com/docs/connectors/building/authentication.md, https://support.claude.com/en/articles/11503834, https://developers.openai.com/api/docs/guides/developer-mode, https://help.openai.com/articles/12584461, https://better-auth.com/docs/plugins/mcp, https://www.better-auth.com/docs/plugins/api-key, https://workos.com/blog/client-id-metadata-documents-cimd-oauth-client-registration-mcp
- **A2A:** https://a2a-protocol.org/latest/specification/, https://a2a-protocol.org/latest/topics/a2a-and-mcp/, https://a2a-protocol.org/latest/topics/agent-discovery/, https://linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year
- **Security:** https://genai.owasp.org/llmrisk/llm01-prompt-injection/, https://genai.owasp.org/llmrisk/llm062025-excessive-agency/, https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/, https://goteleport.com/blog/owasp-top-10-agentic-applications, https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/, https://christian-schneider.net/blog/persistent-memory-poisoning-in-ai-agents/, https://kiteworks.substack.com/p/ai-agent-memory-poisoning-owasp-defense, https://www.paloaltonetworks.com/blog/?p=349925, https://atlasgo.io/guides/orms/prisma/row-level-security
- **Agent design:** https://www.anthropic.com/engineering/building-effective-agents, https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents, https://www.anthropic.com/engineering/multi-agent-research-system
- **Market:** https://www.c-sharpcorner.com/article/googles-gemini-agent-brings-shared-memory-and-skills-to-workspace, https://www.aap.com.au/aapreleases/cision20260813ae25659/, https://getunblocked.com/blog/team-memory-hubs-ai-agents/
- **UX patterns:** https://support.gather.town/hc/en-us/articles/15910371306388, https://support.gather.town/hc/en-us/articles/15910325591444, https://support.help.gather.town/articles/2255130889-desk-management, https://www.sowork.com/blog/gather-vs-sowork-active-development-2026, https://slack.com/help/articles/115004151203-Guide-to-Slack-Connect, https://slack.com/help/articles/25084875810707-Adjust-Slack-Connect-banner-visibility, https://docs.slack.dev/ai/agent-entry-and-interaction, https://www.notion.com/help/intro-to-teamspaces, https://help.figma.com/hc/en-us/articles/360040531773-share-files-and-prototypes, https://linear.app/docs/agents-in-linear, https://linear.app/developers/agent-interaction, https://linear.app/developers/aig, https://linear.app/docs/allowed-email-domains
