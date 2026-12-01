# Brigade AI: agents + playbooks plan

Direction (set Dec 1, 2026): the app does not grow its own AI engine. It makes its data
reachable to agents through a connection (MCP server), records what happens (activity log),
starts playbooks on a schedule or an event, and gives coaches one place to approve what
agents draft. The intelligence lives in agents + written skills (playbooks).

## Architecture

```
 clock (app cron) ─┐
                   ├─> rules check (on? cooldown? budget?) ─> agent run ─> draft ─> coach approves ─> sent + logged
 activity log ─────┘                                            │
                                                                └─ reads/writes only through the Brigade MCP connection
```

1. **Brigade MCP connection** — `functions/api/mcp` (streamable HTTP), bearer token per agent.
   Each agent is a user with a role (e.g. `agent_retention`, `agent_nutrition`), so the
   existing permission system scopes what it sees.
   - Read: members, attendance, bookings, scores/PRs, lifts, workouts/programming,
     memberships/payment status, nutrition logs and targets, coach notes, messages (only for
     members who opted in), activity log.
   - Write (draft-only): `draft_message`, `add_coach_note`, `create_task`. Nothing sends directly.
2. **Activity log** — `activity` table: `id, at, type, client_id, actor, data`. Written from
   existing handlers (booking made/cancelled, checked in, no-show, score logged, PR,
   payment failed/recovered, membership start/end, nutrition check-in, message sent).
   This is the event source for triggers and the history agents read.
3. **Wodify history import** — attendance and score history for every member, so agents and
   PRs see years, not weeks. Reuses the Wodify import code.
4. **Playbooks** (app_state `playbooks` + table `playbook_runs`)
   - Per playbook: enabled, trigger (cron time or event type + condition), cooldown per member,
     approver role, daily/monthly cost cap, skill name.
   - `playbook_runs`: trigger, client, status, output draft id, tokens/cost, error.
   - Cron tick evaluates schedules; activity inserts evaluate event triggers (queued, then the
     cron or a queue consumer starts the agent so requests stay fast).
5. **Agent runner** — Anthropic Managed Agents (hosted, schedulable, startable by API on an
   event). Mac mini / Mission Control is back office only and can use the same connection.
6. **Approval list** — "To approve" on the coach home screen: approve / edit / skip.
   Edits are kept (they teach the voice). Approved messages go through app chat/push; SMS via
   GHL later.
7. **Results** — each outreach is checked 14 days later (did they book/attend?). Monthly churn,
   visits/member, trial→member, draft accept/edit rate, cost per run.

## Playbook catalog

| Playbook | Trigger | Output |
|---|---|---|
| Retention check-in | daily 7am: visits down ≥40% vs their 8-week average, or 10+ days no visit, or 3 no-shows in 14 days | personal check-in draft |
| Contract / membership ending | 30 days before end | renewal conversation draft + coach task |
| Failed payment | `payment_failed` | friendly billing note + front-desk task |
| PR congrats | `pr` | short congrats draft (batched daily) |
| Milestones | 50/100/250/500 classes, anniversaries, birthdays | shout-out draft |
| New member first 30 days | day 1, 3, 7, 14, 30 after start | onboarding touches, booking nudge if <2 visits/week |
| Coming back from injury | coach note tagged injury, then first booking | coach briefing + scaling note |
| Pre-class coach briefing | 60 min before each class | who's new, returning, injured, near a PR, birthday |
| Monday owner briefing | Mon 6am | revenue, attendance, class fill, at-risk list, what changed |
| Weekly Build draft | Thu 9am | next week's Build version from Mayhem + recent history + philosophy |
| Percentage loads | workout published with % work | per-member loads from PRs |
| Nutrition check-in feedback | check-in submitted / Sun night | feedback draft vs targets |
| Lead / trial follow-up | GHL lead or trial booked (phase 5) | follow-up sequence drafts |
| Class fill | class <40% booked 24h out | invite drafts to regulars who usually attend that time |

## Defaults (change anytime in Settings)

- Every client-facing message needs approval to start.
- App messages only to start; GHL SMS added later.
- Message history visible to agents only for members who opt in.
- Approvers: owner first, then all coaches.
- Cost cap: $150/month to start, alert at 80%.
- Cooldown: max one outreach per member per 14 days across playbooks.

## Build order

0. Publish `wodify-import` (needs owner OK).
1. Activity log table + writes from existing handlers + tests.
2. MCP connection: read tools, then draft-only write tools; agent roles; tests.
3. Wodify history import (attendance + scores).
4. Playbooks: settings UI, `playbook_runs`, cron + event evaluation, cooldowns, cost caps.
5. Approval list on the coach home screen.
6. Skills: retention check-in first (run by hand with Eric for a week), then Monday briefing,
   pre-class briefing, PR/milestones, Build draft, nutrition.
7. Hook up Managed Agents runner; measure.

## Current state (Dec 1, 2026)

- Branch `wodify-import`: Wodify programming import + nightly sync, workout versions
  (Freedom/Independence/Build/Liberty), Rx toggle, Wodify-style lift PRs, each-round scoring,
  Gym settings. 177 tests pass. Not yet published.
- After publishing: press Save once in Settings → Gym → Edit versions, then Import from Wodify
  for CrossFit.
