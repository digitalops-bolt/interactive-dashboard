import { cachedQuery } from "@/lib/bigquery";

const A = "cubbyboltdata.analytics";
const S = "cubbyboltdata.stg";

export type Direction = "up" | "down" | "flat";
export type StatusTone = "green" | "red" | "amber" | "neutral";

/**
 * Narrowed on purpose: this used to be `string`, so adding a status compiled fine while
 * silently missing STATUS_ORDER (sorting it as "Stable"), the badge colour maps, and the AI
 * narration's NEEDS_ACTION set. Keep it a union so tsc points at every site.
 */
export type StatusLabel =
  | "Sharp drop"
  | "Declining"
  | "Watch"
  | "Filling at lower rates"
  | "Higher rate, fewer units"
  | "Stable"
  | "Growing";

export interface MonthPoint {
  month: string; // 'YYYY-MM'
  occPct: number | null; // unit occupancy %, end-of-month snapshot
  occupied: number | null; // occupied units at that snapshot (drives the noise guard)
  revenue: number | null; // net revenue for the month
  netRentals: number | null; // move-ins − move-outs for the month
  moveOuts: number | null; // move-outs for the month (used by the AI overview)
}

export interface PortfolioTrend {
  portfolio: string;
  months: MonthPoint[]; // chronological, up to 6 complete months
  occChange: number | null; // point difference, latest complete month vs 3 months earlier
  revChange: number | null; // relative % (avg last 3 vs avg first 3)
  occTrend: Direction;
  revTrend: Direction;
  // Recency signals. All three are point differences, so they're directly comparable.
  momDropPts: number | null; // latest month − prior month (negative = fell)
  drawdownPts: number | null; // latest month − best month in the window
  unitsLostMoM: number | null; // occupied units lost vs prior month (positive = lost)
  unitsLostPeak: number | null; // occupied units lost vs the peak month
  // Live figures for the current, partial month (the 6-month window excludes it).
  // currentRevenue is month-to-date, so it is NOT comparable to the full-month columns.
  currentOccPct: number | null;
  currentRevenue: number | null;
  currentNetRentals: number | null;
  status: { label: StatusLabel; tone: StatusTone };
}

// Trend thresholds. Occupancy in points (shown with %); revenue in relative %.
// Exported so the AI overview's "low-growth Stable" filter uses these values rather than
// re-hardcoding them.
export const OCC_FLAT = 1.5;
export const REV_FLAT = 3;

// Drop watchdog — for the ACUTE month-over-month fall the 3-month trend cannot see. Slow
// erosion is already the trend's job (a portfolio bleeding a few points a month ends up
// "Declining"), so drawdown-from-peak is reported but deliberately does NOT set the status:
// tested against live data it labelled portfolios that had merely drifted below an old peak
// as "Sharp drop" while their last month barely moved.
//
// Deliberately NO absolute-occupancy gate: a level floor (e.g. "below 85%") misjudges
// low-occupancy portfolios that are improving, and every portfolio has its own baseline — so
// these are magnitude-of-change only. Calibrated against 508 portfolio-months since 2025-05,
// where the typical monthly swing is ±2.5pts: a ≥5pt drop occurs in 5.3% of months, ≥8pt in 2.2%.
const SHARP_MOM_PTS = -8;
const WATCH_MOM_PTS = -4;
/**
 * Noise guard: the drop must also move real units. Small portfolios swing wildly in percentage
 * terms (Pittsburgh has 67 units, so one unit is 1.5pts) and would otherwise flag constantly.
 * This scales with portfolio size rather than gating on occupancy level.
 */
const MIN_UNITS_LOST = 5;

function avg(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Point difference between two occupancy snapshots — never an average (house rule). */
function occDir(from: number | null, to: number | null): Direction {
  if (from == null || to == null) return "flat";
  const d = to - from;
  return d > OCC_FLAT ? "up" : d < -OCC_FLAT ? "down" : "flat";
}

function revDir(firstAvg: number | null, lastAvg: number | null): Direction {
  if (firstAvg == null || lastAvg == null || firstAvg === 0) return "flat";
  const r = (lastAvg / firstAvg - 1) * 100;
  return r > REV_FLAT ? "up" : r < -REV_FLAT ? "down" : "flat";
}

function trendStatus(occ: Direction, rev: Direction): { label: StatusLabel; tone: StatusTone } {
  if (occ === "up" && rev === "up") return { label: "Growing", tone: "green" };
  if (occ === "down" && rev === "down") return { label: "Declining", tone: "red" };
  if (occ === "up" && rev === "down") return { label: "Filling at lower rates", tone: "amber" };
  if (occ === "down" && rev === "up") return { label: "Higher rate, fewer units", tone: "amber" };
  return { label: "Stable", tone: "neutral" };
}

/**
 * First match wins. The watchdog outranks the 3-month trend because an acute fall is the more
 * actionable fact — and because averaging used to bury it: a portfolio could shed 13 points in
 * a month and still read "Growing" while the trailing-3-month mean rose.
 *
 * Note the "Growing requires no recent drop" rule is handled by precedence itself: any drop
 * material enough to disqualify growth already claims the row as Watch or Sharp drop.
 */
function statusFor(
  occ: Direction,
  rev: Direction,
  mom: number | null,
  unitsMoM: number | null,
): { label: StatusLabel; tone: StatusTone } {
  const momFired = (t: number) => mom != null && mom <= t && (unitsMoM ?? 0) >= MIN_UNITS_LOST;

  if (momFired(SHARP_MOM_PTS)) return { label: "Sharp drop", tone: "red" };
  const trend = trendStatus(occ, rev);
  if (trend.label === "Declining") return trend;
  if (momFired(WATCH_MOM_PTS)) return { label: "Watch", tone: "amber" };
  return trend;
}

const STATUS_ORDER: Record<StatusLabel, number> = {
  "Sharp drop": 0,
  Declining: 1,
  Watch: 2,
  "Higher rate, fewer units": 3,
  "Filling at lower rates": 3,
  Stable: 4,
  Growing: 5,
};

/**
 * Per-portfolio last-6-complete-months trend of unit occupancy (end-of-month snapshot) and
 * net revenue, plus a deterministic "decision tree" status from the occupancy×revenue
 * direction and the recent-drop watchdog. Athens is already excluded upstream in both
 * source tables.
 */
export async function getPortfolioTrends(): Promise<PortfolioTrend[]> {
  const monthKey = new Date().toISOString().slice(0, 7);
  const dayKey = new Date().toISOString().slice(0, 10);
  const [rows, currentRows] = await Promise.all([
    cachedQuery<{
      mo: string;
      portfolio: string;
      occ_pct: number | null;
      occupied: number | null;
      revenue: number | null;
      net: number | null;
      move_outs: number | null;
    }>(
    `WITH bounds AS (
       SELECT DATE_SUB(DATE_TRUNC(CURRENT_DATE(), MONTH), INTERVAL 6 MONTH) AS lo,
              DATE_TRUNC(CURRENT_DATE(), MONTH) AS hi
     ),
     month_ends AS (
       SELECT DATE_TRUNC(date, MONTH) AS mo, MAX(date) AS end_date
       FROM \`${A}.occupancy_daily\`, bounds
       WHERE date >= bounds.lo AND date < bounds.hi
       GROUP BY mo
     ),
     occ AS (
       SELECT FORMAT_DATE('%Y-%m', o.date) AS mo, o.portfolio_name AS portfolio,
              ROUND(SUM(o.occupied_units) / SUM(o.total_units) * 100, 1) AS occ_pct,
              SUM(o.occupied_units) AS occupied
       FROM \`${A}.occupancy_daily\` o
       JOIN month_ends me ON o.date = me.end_date
       WHERE o.portfolio_name IS NOT NULL
       GROUP BY mo, portfolio
     ),
     rev AS (
       SELECT FORMAT_DATE('%Y-%m', DATE_TRUNC(p.payment_date, MONTH)) AS mo, p.portfolio AS portfolio,
              CAST(SUM(p.net_revenue) AS FLOAT64) AS revenue
       FROM \`${S}.payments_daily\` p, bounds
       WHERE p.portfolio IS NOT NULL AND p.payment_date >= bounds.lo AND p.payment_date < bounds.hi
       GROUP BY mo, portfolio
     ),
     moves AS (
       SELECT FORMAT_DATE('%Y-%m', DATE_TRUNC(f.date, MONTH)) AS mo, f.portfolio AS portfolio,
              SUM(f.move_ins) - SUM(f.move_outs) AS net, SUM(f.move_outs) AS move_outs
       FROM \`${A}.facility_daily\` f, bounds
       WHERE f.portfolio IS NOT NULL AND f.date >= bounds.lo AND f.date < bounds.hi
       GROUP BY mo, portfolio
     )
     SELECT COALESCE(occ.mo, rev.mo, moves.mo) AS mo,
            COALESCE(occ.portfolio, rev.portfolio, moves.portfolio) AS portfolio,
            occ.occ_pct, occ.occupied, rev.revenue, moves.net, moves.move_outs
     FROM occ
     FULL OUTER JOIN rev ON occ.mo = rev.mo AND occ.portfolio = rev.portfolio
     FULL OUTER JOIN moves
       ON COALESCE(occ.mo, rev.mo) = moves.mo
      AND COALESCE(occ.portfolio, rev.portfolio) = moves.portfolio
     ORDER BY portfolio, mo`,
      {
        // v2: added occupied_units (noise guard) and the NOT NULL portfolio filter.
        cacheKey: "decision-tree-trends-v2",
        keyParts: [monthKey],
        revalidate: 21_600,
      },
    ),
    // The 6-month window is complete months only, so the current partial month is invisible to
    // it. These two live figures show whether a drop is still running or already recovering.
    cachedQuery<{
      portfolio: string;
      occ_pct: number | null;
      revenue: number | null;
      net: number | null;
    }>(
      `WITH cur AS (
         SELECT portfolio_name AS portfolio,
                ROUND(SUM(occupied_units) / SUM(total_units) * 100, 1) AS occ_pct
         FROM \`${A}.occupancy_daily\`
         WHERE date = (SELECT MAX(date) FROM \`${A}.occupancy_daily\`)
           AND portfolio_name IS NOT NULL
         GROUP BY portfolio
       ),
       mtd AS (
         SELECT portfolio AS portfolio, SUM(move_ins) - SUM(move_outs) AS net
         FROM \`${A}.facility_daily\`
         WHERE portfolio IS NOT NULL
           AND date >= DATE_TRUNC(CURRENT_DATE(), MONTH)
           AND date < CURRENT_DATE()
         GROUP BY portfolio
       ),
       mtd_rev AS (
         SELECT portfolio AS portfolio, CAST(SUM(net_revenue) AS FLOAT64) AS revenue
         FROM \`${S}.payments_daily\`
         WHERE portfolio IS NOT NULL
           AND payment_date >= DATE_TRUNC(CURRENT_DATE(), MONTH)
           AND payment_date < CURRENT_DATE()
         GROUP BY portfolio
       )
       SELECT COALESCE(cur.portfolio, mtd.portfolio, mtd_rev.portfolio) AS portfolio,
              cur.occ_pct, mtd.net, mtd_rev.revenue
       FROM cur
       FULL OUTER JOIN mtd ON cur.portfolio = mtd.portfolio
       FULL OUTER JOIN mtd_rev ON COALESCE(cur.portfolio, mtd.portfolio) = mtd_rev.portfolio`,
      {
        // v2: added month-to-date revenue so the "Now" column can follow the metric toggle.
        cacheKey: "decision-tree-current-v2",
        keyParts: [dayKey],
        revalidate: 21_600,
      },
    ),
  ]);
  const currentByPortfolio = new Map(
    currentRows.map((r) => [
      r.portfolio,
      {
        occPct: r.occ_pct == null ? null : Number(r.occ_pct),
        revenue: r.revenue == null ? null : Number(r.revenue),
        net: r.net == null ? null : Number(r.net),
      },
    ]),
  );

  // The 6 chronological month labels present in the data.
  const months = Array.from(new Set(rows.map((r) => r.mo))).sort().slice(-6);
  const byPortfolio = new Map<
    string,
    Map<
      string,
      {
        occPct: number | null;
        occupied: number | null;
        revenue: number | null;
        netRentals: number | null;
        moveOuts: number | null;
      }
    >
  >();
  for (const r of rows) {
    if (!byPortfolio.has(r.portfolio)) byPortfolio.set(r.portfolio, new Map());
    byPortfolio.get(r.portfolio)!.set(r.mo, {
      occPct: r.occ_pct == null ? null : Number(r.occ_pct),
      occupied: r.occupied == null ? null : Number(r.occupied),
      revenue: r.revenue == null ? null : Number(r.revenue),
      netRentals: r.net == null ? null : Number(r.net),
      moveOuts: r.move_outs == null ? null : Number(r.move_outs),
    });
  }

  const round1 = (v: number) => Math.round(v * 10) / 10;

  const trends: PortfolioTrend[] = [];
  for (const [portfolio, monthMap] of byPortfolio) {
    const series: MonthPoint[] = months.map((m) => ({
      month: m,
      occPct: monthMap.get(m)?.occPct ?? null,
      occupied: monthMap.get(m)?.occupied ?? null,
      revenue: monthMap.get(m)?.revenue ?? null,
      netRentals: monthMap.get(m)?.netRentals ?? null,
      moveOuts: monthMap.get(m)?.moveOuts ?? null,
    }));

    // Occupancy trend is snapshot-vs-snapshot: the latest complete month against the month
    // three earlier. Averaging three snapshots (the old basis) both broke the house rule that
    // occupancy is never averaged and let a single collapsing month hide behind two good ones.
    const latest = series[series.length - 1];
    const threeEarlier = series[series.length - 4];
    const prior = series[series.length - 2];
    const occTrend = occDir(threeEarlier?.occPct ?? null, latest?.occPct ?? null);

    // Revenue is a monthly flow, where averaging is legitimate — left on its original basis.
    const revFirst = avg(series.slice(0, 3).map((p) => p.revenue));
    const revLast = avg(series.slice(-3).map((p) => p.revenue));
    const revTrend = revDir(revFirst, revLast);

    // Recency signals. A null latest snapshot means a stalled feed: leave them null so a dead
    // portfolio can't score as growing on the months it still has.
    const latestOcc = latest?.occPct ?? null;
    const momDropPts =
      latestOcc != null && prior?.occPct != null ? round1(latestOcc - prior.occPct) : null;
    const occValues = series.map((p) => p.occPct).filter((v): v is number => v != null);
    const peak = occValues.length ? Math.max(...occValues) : null;
    const drawdownPts = latestOcc != null && peak != null ? round1(latestOcc - peak) : null;

    const latestUnits = latest?.occupied ?? null;
    const unitsLostMoM =
      latestUnits != null && prior?.occupied != null ? prior.occupied - latestUnits : null;
    const peakMonth = series.reduce<MonthPoint | null>(
      (best, p) => (p.occPct != null && (best == null || p.occPct > best.occPct!) ? p : best),
      null,
    );
    const unitsLostPeak =
      latestUnits != null && peakMonth?.occupied != null
        ? peakMonth.occupied - latestUnits
        : null;

    const current = currentByPortfolio.get(portfolio);

    trends.push({
      portfolio,
      months: series,
      occChange:
        latestOcc != null && threeEarlier?.occPct != null
          ? round1(latestOcc - threeEarlier.occPct)
          : null,
      revChange:
        revFirst != null && revLast != null && revFirst !== 0
          ? Math.round((revLast / revFirst - 1) * 100)
          : null,
      occTrend,
      revTrend,
      momDropPts,
      drawdownPts,
      unitsLostMoM,
      unitsLostPeak,
      currentOccPct: current?.occPct ?? null,
      currentRevenue: current?.revenue ?? null,
      currentNetRentals: current?.net ?? null,
      status: statusFor(occTrend, revTrend, momDropPts, unitsLostMoM),
    });
  }

  // Surface problems first: Sharp drop → Declining → Watch → mixed → Stable → Growing. Within
  // a status, worst first by the most negative point movement (all three are point diffs, so
  // they're directly comparable).
  const severity = (t: PortfolioTrend) =>
    Math.min(t.momDropPts ?? 0, t.drawdownPts ?? 0, t.occChange ?? 0);
  return trends.sort((a, b) => {
    const sa = STATUS_ORDER[a.status.label];
    const sb = STATUS_ORDER[b.status.label];
    if (sa !== sb) return sa - sb;
    return severity(a) - severity(b);
  });
}

// ── Extra per-portfolio context for the monthly AI overview ───────────────────

export interface PortfolioContext {
  portfolio: string;
  occPct: number | null; // current unit occupancy %
  vacant: number; // rentable − occupied (rentable units sitting empty)
  unavailable: number; // unrentable units
  totalUnits: number;
  availabilityPct: number | null; // vacant / total * 100
  topAvailGroup: { facility: string; group: string; available: number } | null;
  inAuction: number; // active leases currently in auction
}

/**
 * Latest-snapshot availability + top-availability pricing group per portfolio (from
 * occupancy_daily), plus active auctions (from leases_enriched). Feeds the AI overview.
 */
export async function getPortfolioContext(): Promise<PortfolioContext[]> {
  const monthKey = new Date().toISOString().slice(0, 7);
  const [groupRows, auctionRows] = await Promise.all([
    cachedQuery<{
      portfolio: string;
      facility: string;
      grp: string | null;
      available: number;
      occupied: number;
      total: number;
      unavailable: number;
    }>(
      `SELECT portfolio_name AS portfolio, facility_name AS facility, pricing_group_name AS grp,
              SUM(rentable_units) - SUM(occupied_units) AS available,
              SUM(occupied_units) AS occupied, SUM(total_units) AS total,
              SUM(unrentable_units) AS unavailable
       FROM \`${A}.occupancy_daily\`
       WHERE date = (SELECT MAX(date) FROM \`${A}.occupancy_daily\`)
       GROUP BY portfolio, facility, grp`,
      { cacheKey: "decision-tree-ctx-occ", keyParts: [monthKey], revalidate: 21_600 },
    ),
    cachedQuery<{ portfolio: string; in_auction: number }>(
      `SELECT portfolio_name AS portfolio, SUM(is_in_auction) AS in_auction
       FROM \`${S}.leases_enriched\`
       WHERE is_active = 1 AND portfolio_name IS NOT NULL
       GROUP BY portfolio`,
      { cacheKey: "decision-tree-ctx-auction", keyParts: [monthKey], revalidate: 21_600 },
    ),
  ]);

  const auctionByPortfolio = new Map(
    auctionRows.map((r) => [r.portfolio, Number(r.in_auction ?? 0)]),
  );

  const acc = new Map<
    string,
    {
      occupied: number;
      total: number;
      rentable: number;
      unavailable: number;
      top: { facility: string; group: string; available: number } | null;
    }
  >();
  for (const r of groupRows) {
    if (!r.portfolio) continue;
    const cur =
      acc.get(r.portfolio) ??
      { occupied: 0, total: 0, rentable: 0, unavailable: 0, top: null as null | { facility: string; group: string; available: number } };
    const available = Number(r.available ?? 0);
    cur.occupied += Number(r.occupied ?? 0);
    cur.total += Number(r.total ?? 0);
    cur.rentable += Number(r.occupied ?? 0) + available; // occupied + available = rentable
    cur.unavailable += Number(r.unavailable ?? 0);
    if (available > 0 && (!cur.top || available > cur.top.available)) {
      cur.top = { facility: r.facility, group: r.grp ?? "Uncategorized", available };
    }
    acc.set(r.portfolio, cur);
  }

  return Array.from(acc.entries()).map(([portfolio, a]) => {
    const vacant = Math.max(0, a.rentable - a.occupied);
    return {
      portfolio,
      occPct: a.total > 0 ? Math.round((a.occupied / a.total) * 1000) / 10 : null,
      vacant,
      unavailable: a.unavailable,
      totalUnits: a.total,
      availabilityPct: a.total > 0 ? Math.round((vacant / a.total) * 1000) / 10 : null,
      topAvailGroup: a.top,
      inAuction: auctionByPortfolio.get(portfolio) ?? 0,
    };
  });
}
