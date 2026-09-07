import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { computeDelta, type DeltaKind } from "@/lib/format";
import { TrendDelta } from "@/components/trend-delta";

export interface KpiComparison {
  label: string;
  current: number;
  baseline: number | null;
  kind: DeltaKind;
}

/** A per-source split shown under the headline value (e.g. move-ins by online / phone). */
export interface KpiBreakdown {
  label: string;
  value: string;
}

export function KpiCard({
  title,
  value,
  hint,
  tone = "default",
  comparisons,
  higherIsBetter = true,
  breakdown,
  action,
}: {
  title: string;
  value: string;
  hint?: string;
  tone?: "default" | "positive" | "negative";
  comparisons?: KpiComparison[];
  higherIsBetter?: boolean;
  breakdown?: KpiBreakdown[];
  /**
   * A small control rendered beside the title — for a filter that affects only THIS metric, so
   * it sits on the card it changes rather than looking page-wide.
   */
  action?: ReactNode;
}) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="truncate text-sm font-medium text-muted-foreground">{title}</p>
        {action ? <div className="-mt-0.5 shrink-0">{action}</div> : null}
      </div>
      <p
        className={cn(
          "mt-2 text-2xl font-semibold leading-tight tracking-tight tabular-nums",
          tone === "positive" && "text-emerald-600 dark:text-emerald-500",
          tone === "negative" && "text-red-600 dark:text-red-500",
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</p> : null}
      {breakdown && breakdown.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {breakdown.map((b) => (
            <span key={b.label}>
              <span className="font-medium tabular-nums text-foreground">{b.value}</span>{" "}
              {b.label}
            </span>
          ))}
        </div>
      ) : null}
      {comparisons && comparisons.length > 0 ? (
        <div className="mt-2 flex flex-col gap-0.5">
          {comparisons.map((c) => (
            <TrendDelta
              key={c.label}
              delta={computeDelta(c.current, c.baseline, c.kind)}
              label={c.label}
              higherIsBetter={higherIsBetter}
            />
          ))}
        </div>
      ) : null}
    </Card>
  );
}
