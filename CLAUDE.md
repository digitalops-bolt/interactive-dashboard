# Bolt Storage Dashboard — working rules

Internal BigQuery dashboard (Next.js 14 App Router) at dashboard.boltstorage.com.
**Deep context (read on demand, both gitignored/local):** `PROJECT_SUMMARY.md` = architecture,
every table + relationships, incidents log, ops gotchas. `data_model_doc.md` = raw schemas.

## Data flow (the load-bearing pattern)
- Each `app/(dashboard)/<route>` server component reads its data from a matching module in
  `lib/queries/` (`overview`, `portfolio-detail`, `ads-overview`, `unrentable`, `decision-tree`).
  Those modules build SQL from `lib/metrics.ts` helpers and run it through `cachedQuery()` — page
  components never call BigQuery directly. Add a page → add its `lib/queries/<route>.ts`.
- AI narration lives in `lib/ai/` (`briefing.ts`, `decision-tree-overview.ts`); both take
  already-computed numbers and only narrate (see Reuse rules below).
- Only API route: `app/api/briefing/route.ts`, secured by `BRIEFING_WEBHOOK_SECRET` (n8n calls it;
  keep the secret check). No test framework is configured.

## Metric rules (never deviate)
- Revenue = net = APPROVED − REFUNDED from `stg.payments_daily`, **always excluding Athens
  (`fac_N6KyhPVbCX3`)** — matches the company's Weekly Revenue Summary.
- Occupancy = **unit occupancy** (occupied/total units), a **snapshot at the window's last day**,
  never averaged. Label it "Unit occupancy".
- Occupancy deltas display as **point difference with a % sign**: 80%→70% = **−10%** (never "pp",
  never relative %). Revenue/ads deltas = relative %; move counts = absolute.
- Flow windows are half-open `[start, end)` and **exclude today**. `DATA_FLOOR = 2025-05-01`
  (Jan–Apr 2025 are NOT backfillable — 6-facility pilot / partial April).
- Move-ins exclude `IMPORT` leases. Ads: use `p_ads_CampaignBasicStats` (never `CampaignStats`);
  label→portfolio attribution lives in `lib/ads.ts`. Ads history starts 2025-12-01.
- **Parking splits occupancy only.** `occupancy_daily.unit_category` is
  `Large|Medium|Small|Parking` (never null) — filter with the column, not a pricing-group `LIKE`.
  `payments_daily` and `facility_daily` are facility×day with **no unit-type dimension** (the unit
  grain dies in staging, and raw `cubby-partner-data` isn't readable by the app's SA), so
  parking-excluded revenue/moves are impossible without a pipeline change — a measured
  `leases_enriched` workaround misses `facility_daily` by −3.4%..+17.8%/month. Toggle helpers:
  `parseParkingSpec`/`parkingPredicate`/`parkingKeyParts` (`lib/metrics.ts`); default is inclusive
  and `parkingKeyParts` returns `[]` so existing cache keys are unchanged.
- Decision-tree status: occupancy trend is **snapshot vs snapshot** (latest complete month vs 3
  earlier), plus an acute-drop watchdog (Sharp ≥8pts, Watch ≥4pts MoM, both needing ≥5 units lost).
  Magnitude only — **never gate on occupancy level**; a low-occupancy portfolio that's improving is
  a different story from a high one that's falling. Drawdown-from-peak is reported, not a trigger
  (slow erosion is what "Declining" is for).

## Security rules (never deviate)
- BigQuery/Anthropic/Clerk-secret/PostHog-personal keys are **server-only** — never `NEXT_PUBLIC_`,
  never imported into `"use client"` files (type-only imports are fine). `lib/bigquery.ts`,
  `lib/posthog-admin.ts`, `lib/ai/*` carry `import "server-only"`.
- BigQuery: **parameterized queries only** for user input; `maximumBytesBilled` cap stays.
- Auth is invite-only and fail-closed. New pages go under `app/(dashboard)/` (middleware + layout
  gate them automatically). Role-gated pages: add to `ROUTE_RULES` in `lib/roles.ts` **and**
  re-check the role server-side in the page (see `/admin`, `/decision-tree`).
- Next 14 gotcha: dynamic route `params` arrive **percent-encoded** — `decodeURIComponent` them.

## Reuse before writing new
- Queries: `cachedQuery()` (`lib/bigquery.ts`) + `RangeSpec`/`windowBounds`/`comparisonPredicate`
  (`lib/metrics.ts`). Deltas: `computeDelta` (`lib/format.ts`, kind `pp` for occupancy).
- UI: `KpiCard`, `Card` primitives, `TrendDelta`, `RangeFilter`, sortable-table pattern in
  `components/tables/*`, `CollapsibleSection`. Nav items: `components/layout/nav.ts`.
- Every new interactive control fires a PostHog event via `track()` (`lib/analytics.ts`) —
  autocapture is off by design.
- AI features: numbers computed deterministically first (`lib/insights.ts` pattern), Claude only
  narrates; cache with `unstable_cache` (briefing = per data-day, decision-tree = per month);
  graceful fallback when `ANTHROPIC_API_KEY` is absent.

## Workflow
- **Feature branch → local test → merge to `main`.** Pushing `main` auto-deploys Vercel prod.
  Env-var changes need a **manual Redeploy** (they don't trigger builds).
- **Git push/pull/fetch only inside WSL** (`wsl -d ubuntu-22.04 bash -lc "cd '/home/pipesco93/bolt
  storage/interactive_dashboard' && git push …"`) — the `github.com-bolt` SSH alias exists only there.
- Verify before commit (run in WSL): `npx tsc --noEmit && npx next lint && npx next build`.
- Local auth-off testing (to curl gated pages): run dev with Clerk keys blanked —
  `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY= CLERK_SECRET_KEY= npx next dev -p 3003` (dev-mode middleware
  passes through; prod mode fails closed). Dev server for browser use: launch config `bolt-dashboard`.
- n8n owns the data syncs ("BQ Daily Sync" etc.); rewrite windows: payments 95d, turnover/ads-spend
  3d, conversions/facility_daily 7d. The May 2025 backfill sits outside these — don't "fix" it.
