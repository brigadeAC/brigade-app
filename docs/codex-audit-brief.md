# Code audit brief

You are auditing the Brigade Athletic Club app: a gym management and coaching app for one CrossFit gym
(about 150 members), planned to serve 10–100 gyms later. Read this whole brief before starting.

## The app
- Front end: React 18 + Vite + shadcn/ui in `src/` (pages in `src/pages`, shared code in `src/lib`,
  API client in `src/api/base44Client.js` — a compatibility layer named after the platform it left).
- Back end: one Cloudflare Pages Function, `functions/api/[[path]].js` (~10k lines). Routes: `/api/auth/*`,
  `/api/entities/<Type>` (generic CRUD over a JSON document table), `/api/functions/<name>` (named server
  functions via `runFunction`), `/api/chat/*`, `/api/files/*`, `/api/cron/*`, webhooks (Stripe), `/api/health`.
- Data: Cloudflare D1 (SQLite). `entities(id, entity_type, data JSON, ...)`, `users`, `app_state` key/value,
  `audit_log`, `chat_*` tables. Schema is created at runtime by `ensureSchema`. Files in R2 (`env.FILES`).
- Auth: bearer tokens signed with `AUTH_SECRET`; passkeys (`functions/api/_lib/passkeys.js`); roles
  admin / manager / coach / member plus fine-grained permissions (e.g. `settings.manage`); guardians for minors.
  `PUBLIC_FUNCTIONS` lists functions callable while signed out.
- Integrations: Stripe (billing, webhooks), Wodify API (programming import + nightly sync), web push (VAPID),
  email (SMTP/Resend), LLM calls ("Ask Brigade"), a cron Worker in `workers/program-cron`.
- Tests: `npm test` (Node test runner, starts the real Function against a local D1 via wrangler;
  `tests/server.mjs` is the harness). `npm run check` = lint + build + tests.
- Ops: `tools/backup-db.sh`, `tools/backup-all.sh`, `tools/restore.sh`; runbook `docs/disaster-recovery.md`.

## What to audit, in priority order
1. **Security and privacy.** Authorization on every route and named function (can a member read or change
   another member's data, a coach do admin-only things, a signed-out user reach anything beyond
   `PUBLIC_FUNCTIONS`?). Generic entity CRUD: which types/fields each role may read and write, mass-assignment
   (e.g. setting `role`, `created_by`, `client_id`). Token signing/expiry, password reset and invite flows,
   passkeys, rate limiting, webhook signature checks, file upload/download access (`/api/files`,
   `/api/chat/media`), SQL built from strings, XSS (any `dangerouslySetInnerHTML`, imported HTML from Wodify),
   secrets in code or logs, data for minors/guardians, what a member can learn about other members (leaderboards,
   chat, rosters).
2. **Data integrity.** Money and memberships (billing renewals, Stripe webhook idempotency, refunds), booking
   rules and capacity races, score/PR logic, Wodify import overwriting coach work, cron jobs running twice,
   partial writes without transactions, timezone (America/New_York) and date edge cases.
3. **Reliability.** Unhandled errors, Cloudflare limits (CPU time, subrequests, D1 query/size limits, the
   per-request `ensureSchema`), long loops in requests, backup/restore scripts' correctness.
4. **Scaling to many gyms.** What has to change for multi-tenant (one database vs one per gym), hot spots
   (JSON scans with `json_extract`, missing indexes, full-table loads), the 10k-line single file.
5. **Code quality.** Dead code, duplication, risky patterns, test gaps (important behavior with no test).

## Rules
- Do not change any code. This is a read-only audit; your only output is the report file.
- You may run `npm test`, `npm run lint`, and read-only shell commands. Do not deploy, call `wrangler` against
  remote resources, or contact any external service.
- No secrets or member data are in this copy. If you find something that looks like a real secret, report its
  location without printing it.
- Verify each finding by reading the code path (and a quick test or script where useful). Mark anything you
  couldn't confirm as "suspected". Prefer fewer, real findings over a long list of guesses.

## Report
Write `AUDIT-REPORT.md` in the repo root:
1. Summary: overall health in a few sentences, plus the top 5 things to fix first.
2. Findings table: ID, severity (critical / high / medium / low), area, `file:line`, one-line title.
3. Each finding: what is wrong, a concrete way to trigger it (inputs → bad result), impact, suggested fix.
4. Scaling notes (multi-gym readiness) and test-coverage gaps, as separate short sections.
5. What you checked and found fine, so we know what was covered.
