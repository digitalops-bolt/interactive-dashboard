"use client";

import { useState } from "react";
import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCurrency, formatPercent, formatSignedNumber } from "@/lib/format";
import { track } from "@/lib/analytics";
import type { Direction, PortfolioTrend, StatusTone } from "@/lib/queries/decision-tree";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthLabel(ym: string): string {
  const [, m] = ym.split("-");
  return MONTHS[Number(m) - 1] ?? ym;
}

const STATUS_CLASS: Record<StatusTone, string> = {
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  neutral: "bg-muted text-muted-foreground",
};

function TrendCell({ dir, value }: { dir: Direction; value: number | null }) {
  const Icon = dir === "up" ? ArrowUp : dir === "down" ? ArrowDown : ArrowRight;
  const tone =
    dir === "up"
      ? "text-emerald-600 dark:text-emerald-400"
      : dir === "down"
        ? "text-red-600 dark:text-red-400"
        : "text-muted-foreground";
  const sign = value != null && value > 0 ? "+" : value != null && value < 0 ? "−" : "";
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", tone)}>
      <Icon className="h-3.5 w-3.5" />
      {value == null ? "—" : `${sign}${Math.abs(value)}%`}
    </span>
  );
}

export function DecisionTreeTable({ trends }: { trends: PortfolioTrend[] }) {
  const [metric, setMetric] = useState<"occ" | "rev">("occ");
  const months = trends[0]?.months ?? [];
  // Label of the last complete month, for explaining what a flagged drop is measured against.
  const priorLabel = months.length >= 2 ? monthLabel(months[months.length - 2].month) : "";

  function pick(metricKey: "occ" | "rev") {
    setMetric(metricKey);
    track("decision_tree_metric_toggled", { metric: metricKey });
  }

  const cellValue = (p: { occPct: number | null; revenue: number | null }) =>
    metric === "occ"
      ? formatPercent(p.occPct)
      : formatCurrency(p.revenue, { compact: true });

  // The "Now" cell follows the same toggle. Occupancy is a live snapshot and so is directly
  // comparable to the month columns; revenue is month-TO-DATE and will read low against them.
  const nowValue = (t: PortfolioTrend) =>
    metric === "occ"
      ? formatPercent(t.currentOccPct)
      : formatCurrency(t.currentRevenue, { compact: true });

  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-md border p-0.5 text-sm">
        {(["occ", "rev"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => pick(m)}
            className={cn(
              "rounded px-3 py-1 font-medium transition-colors",
              metric === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {m === "occ" ? "Unit occupancy" : "Revenue"}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="px-3 py-2 text-left font-medium">Portfolio</th>
              {months.map((m) => (
                <th key={m.month} className="px-3 py-2 text-right font-medium">
                  {monthLabel(m.month)}
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium">Now</th>
              <th className="px-3 py-2 text-right font-medium">Occ trend</th>
              <th className="px-3 py-2 text-right font-medium">Rev trend</th>
              <th className="px-3 py-2 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {trends.map((t) => (
              <tr key={t.portfolio} className="border-b last:border-0">
                <td className="px-3 py-2 font-medium">{t.portfolio}</td>
                {t.months.map((p) => (
                  <td key={p.month} className="px-3 py-2 text-right tabular-nums">
                    <div>{cellValue(p)}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {p.netRentals == null ? "" : `net ${formatSignedNumber(p.netRentals)}`}
                    </div>
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums">
                  <div className="border-l pl-3">{nowValue(t)}</div>
                  <div className="border-l pl-3 text-[11px] text-muted-foreground">
                    {t.currentNetRentals == null
                      ? ""
                      : `net ${formatSignedNumber(t.currentNetRentals)}`}
                  </div>
                </td>
                <td className="px-3 py-2 text-right">
                  <TrendCell dir={t.occTrend} value={t.occChange} />
                </td>
                <td className="px-3 py-2 text-right">
                  <TrendCell dir={t.revTrend} value={t.revChange} />
                </td>
                <td className="px-3 py-2 text-right">
                  <span
                    className={cn(
                      "inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
                      STATUS_CLASS[t.status.tone],
                    )}
                  >
                    {t.status.label}
                  </span>
                  {(t.status.label === "Sharp drop" || t.status.label === "Watch") &&
                  t.momDropPts != null ? (
                    <div className="mt-0.5 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
                      {t.momDropPts < 0 ? "−" : "+"}
                      {Math.abs(t.momDropPts)}% vs {priorLabel}
                      {t.unitsLostMoM != null && t.unitsLostMoM > 0
                        ? ` · ${t.unitsLostMoM} units`
                        : ""}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-1 text-[11px] text-muted-foreground">
        <p>
          Net rentals (move-ins − move-outs) are shown under each month, so you can tell demand
          from auction/onsite occupancy changes. <strong>Now</strong> covers the current,
          incomplete month and follows the toggle above: on occupancy it is a live snapshot,
          directly comparable to the month columns; on revenue it is <em>month-to-date</em>, so it
          will read low against the full months beside it.
        </p>
        <p>
          <strong>Occ trend</strong> compares the latest complete month&apos;s occupancy snapshot
          against the month three earlier — snapshots, never averaged, so a recent fall shows up
          instead of being diluted. It is a point difference (80%→70% = −10%).{" "}
          <strong>Rev trend</strong> compares the average of the last 3 months&apos; revenue vs the
          first 3, as a relative %.
        </p>
        <p>
          <strong>Status</strong> takes the first rule that matches.{" "}
          <strong>Sharp drop</strong>: occupancy fell ≥8 points in the last month alone.{" "}
          <strong>Declining</strong>: occupancy and revenue both trending down.{" "}
          <strong>Watch</strong>: a ≥4 point fall in the last month. Otherwise{" "}
          <strong>Growing</strong> (both up), a mixed signal, or <strong>Stable</strong>. The drop
          rules catch the acute monthly fall the 3-month trend can&apos;t see; slow erosion shows
          up as Declining instead.
        </p>
        <p>
          Both drop rules also require at least 5 occupied units lost, so small portfolios
          don&apos;t flag on a one- or two-unit move. There is deliberately no occupancy-level
          cut-off — a low-occupancy portfolio that is improving is a different story from a
          high-occupancy one that is falling, and each portfolio has its own baseline.
        </p>
      </div>
    </div>
  );
}
