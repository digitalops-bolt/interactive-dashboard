import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { KpiCard } from "@/components/kpi-card";
import { RangeFilter } from "@/components/range-filter";
import { ParkingToggle } from "@/components/parking-toggle";
import { PortfolioPicker } from "@/components/portfolio-picker";
import { PerFacilityTable } from "@/components/tables/per-facility-table";
import { PricingGroupTable } from "@/components/tables/pricing-group-table";
import { MarketingCard } from "@/components/marketing-card";
import {
  getAdsByType,
  getConversionsByAction,
  getOccupancyByCategory,
  getPerFacilityBreakdown,
  getPortfolioKpis,
  getPortfolioNames,
  getPricingGroupStatus,
  getUnitStatus,
} from "@/lib/queries/portfolio-detail";
import { currentUser } from "@clerk/nextjs/server";
import {
  parseParkingSpec,
  parseRangeSpec,
  prevPeriodLabel,
  rangeKeyParts,
  rangeLabel,
} from "@/lib/metrics";
import { AUTH_ENABLED } from "@/lib/auth";
import { getRole, portfolioAccess } from "@/lib/roles";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatPercent,
  formatSignedNumber,
  type DeltaKind,
} from "@/lib/format";

export const runtime = "nodejs";

function occBadgeClass(pct: number | null) {
  if (pct == null) return "bg-muted text-muted-foreground";
  if (pct >= 85)
    return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300";
  if (pct >= 75)
    return "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300";
  return "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300";
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
    </div>
  );
}

export default async function PortfolioDetailPage({
  params,
  searchParams,
}: {
  params: { portfolio: string };
  searchParams: {
    range?: string | string[];
    from?: string | string[];
    to?: string | string[];
    parking?: string | string[];
  };
}) {
  // Next 14 delivers dynamic params still percent-encoded ("Bowling%20Green"), so decode
  // before the names-allowlist check and the BigQuery filters. Malformed sequences (e.g.
  // "%zz") throw — fall back to the raw value, which the notFound guard below rejects.
  let portfolio: string;
  try {
    portfolio = decodeURIComponent(params.portfolio);
  } catch {
    portfolio = params.portfolio;
  }
  const range = parseRangeSpec(searchParams ?? {});
  const label = rangeLabel(range);
  const noParking = parseParkingSpec(searchParams ?? {});

  const [allNames, user] = await Promise.all([
    getPortfolioNames(),
    AUTH_ENABLED ? currentUser() : Promise.resolve(null),
  ]);
  // Role-based data gating (no-op until a role gets a portfolio allowlist in lib/roles.ts).
  const allowed = portfolioAccess(AUTH_ENABLED ? getRole(user) : "admin");
  const names = allowed ? allNames.filter((n) => allowed.includes(n)) : allNames;
  if (!names.includes(portfolio)) notFound();

  const [kpis, categories, status, facilities, ads, pricingGroups, conversionRows] =
    await Promise.all([
      getPortfolioKpis(portfolio, range, noParking),
      // Deliberately unfiltered: this is the category breakdown, where Parking is a row of its
      // own — and it's how we detect whether this portfolio has parking at all.
      getOccupancyByCategory(portfolio, range),
      getUnitStatus(portfolio),
      getPerFacilityBreakdown(portfolio, range, noParking),
      getAdsByType(portfolio, range).catch(() => null),
      getPricingGroupStatus(portfolio, range),
      getConversionsByAction(portfolio, range).catch(() => []),
    ]);

  const adSpend = ads ? ads.reduce((s, a) => s + a.spend, 0) : null;
  const adPctRevenue =
    adSpend != null && kpis.revenue > 0 ? (adSpend / kpis.revenue) * 100 : null;
  const netRentals = kpis.moveIns - kpis.moveOuts;

  // Two comparison lines per summary card: previous period + same period last year.
  const ppLabel = prevPeriodLabel(range);
  const cmp = (current: number, kind: DeltaKind, pp: number | null, py: number | null) => [
    { label: ppLabel, current, baseline: pp, kind },
    { label: "vs last year", current, baseline: py, kind },
  ];

  // Only 22 of 35 portfolios have parking; hide the toggle where it would do nothing.
  const hasParking = categories.some((c) => c.category === "Parking" && (c.total ?? 0) > 0);
  // Revenue and move flows are facility-grain with no unit-type dimension — they cannot be
  // split by parking, so blank them rather than imply the filter applied.
  const noSplit = noParking
    ? { reason: "No parking breakdown in the revenue/moves data" }
    : undefined;

  const stripPrefix = (f: string) =>
    f.startsWith(`${portfolio} - `) ? f.slice(portfolio.length + 3) : f;

  const multiFacility = facilities.length > 1;
  const facilityRows = facilities.map((f) => ({
    ...f,
    facility: stripPrefix(f.facility),
  }));
  const facilityNames = facilityRows.map((f) => f.facility);
  const pricingRows = pricingGroups.map((r) => ({
    ...r,
    facility: stripPrefix(r.facility),
  }));

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <header className="space-y-3">
        <Link
          href="/overview"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Overview
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{portfolio}</h1>
            <p className="text-sm text-muted-foreground">
              {facilities.length}{" "}
              {facilities.length === 1 ? "facility" : "facilities"}
              {kpis.occAsOfDate ? ` · unit occupancy as of ${formatDate(kpis.occAsOfDate)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <PortfolioPicker portfolios={names} active={portfolio} />
            {hasParking ? <ParkingToggle excluded={noParking} /> : null}
            <RangeFilter active={range} />
          </div>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Unit occupancy"
          value={formatPercent(kpis.occPct)}
          hint={noParking ? "Latest snapshot · excl. parking" : "Latest snapshot"}
          comparisons={cmp(
            kpis.occPct,
            "pp",
            kpis.prevPeriod.occPct,
            kpis.prevYear.occPct,
          )}
        />
        <KpiCard
          title="Revenue"
          value={formatCurrency(kpis.revenue)}
          hint={`Net · ${label}`}
          unavailable={noSplit}
          comparisons={cmp(
            kpis.revenue,
            "pct",
            kpis.prevPeriod.revenue,
            kpis.prevYear.revenue,
          )}
        />
        <KpiCard
          title="Move-ins"
          value={formatNumber(kpis.moveIns)}
          hint={label}
          tone="positive"
          unavailable={noSplit}
          breakdown={[
            { label: "online", value: formatNumber(kpis.onlineMoveIns) },
            { label: "phone", value: formatNumber(kpis.phoneMoveIns) },
          ]}
          comparisons={cmp(
            kpis.moveIns,
            "count",
            kpis.prevPeriod.moveIns,
            kpis.prevYear.moveIns,
          )}
        />
        <KpiCard
          title="Move-outs"
          value={formatNumber(kpis.moveOuts)}
          hint={label}
          tone="negative"
          higherIsBetter={false}
          unavailable={noSplit}
          comparisons={cmp(
            kpis.moveOuts,
            "count",
            kpis.prevPeriod.moveOuts,
            kpis.prevYear.moveOuts,
          )}
        />
        <KpiCard
          title="Net rentals"
          value={formatSignedNumber(netRentals)}
          hint={label}
          tone={netRentals >= 0 ? "positive" : "negative"}
          unavailable={noSplit}
          comparisons={cmp(
            netRentals,
            "count",
            kpis.prevPeriod.netRentals,
            kpis.prevYear.netRentals,
          )}
        />
        <KpiCard
          title="Ad spend"
          value={adSpend == null ? "—" : formatCurrency(adSpend, { compact: true })}
          hint={adSpend == null ? "needs ads access" : `${label} · portfolio-level`}
        />
        <KpiCard
          title="Ad % of revenue"
          value={adPctRevenue == null ? "—" : formatPercent(adPctRevenue)}
          hint="spend ÷ revenue"
        />
        <KpiCard
          title="Unavailable units"
          value={formatNumber(kpis.unavailable)}
          hint={`of ${formatNumber(kpis.total)} total`}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Unit status</CardTitle>
            <CardDescription>
              Current snapshot · {formatNumber(status.activeLeases)} active leases
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat
                label="Occupied"
                value={formatNumber(status.occupied)}
                tone="text-emerald-600 dark:text-emerald-500"
              />
              <Stat label="Vacant" value={formatNumber(status.vacant)} />
              <Stat
                label="Unavailable"
                value={formatNumber(status.unavailable)}
                tone="text-muted-foreground"
              />
              <Stat label="Overlocked" value={formatNumber(status.overlocked)} />
              <Stat
                label="In auction"
                value={formatNumber(status.inAuction)}
                tone="text-red-600 dark:text-red-500"
              />
              <Stat
                label="Autopay"
                value={
                  status.activeLeases > 0
                    ? formatPercent((status.autopay / status.activeLeases) * 100)
                    : "—"
                }
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Occupancy by unit category</CardTitle>
            <CardDescription>Latest snapshot</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Unit occ.</TableHead>
                    <TableHead className="text-right">Units</TableHead>
                    <TableHead className="text-right">Unavail.</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {categories.map((c) => (
                    <TableRow key={c.category}>
                      <TableCell className="font-medium">{c.category}</TableCell>
                      <TableCell className="text-right">
                        <Badge variant="secondary" className={occBadgeClass(c.occPct)}>
                          {formatPercent(c.occPct)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatNumber(c.occupied)}/{formatNumber(c.total)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatNumber(c.unavailable)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Marketing</CardTitle>
          <CardDescription>
            Ad spend &amp; conversions by campaign type for {label.toLowerCase()} ·
            portfolio-level (Google Ads labels target the market, not individual facilities)
            · counts real rentals only by default — add other conversion actions below; spend
            stays constant either way
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {ads == null ? (
            <p className="text-sm text-muted-foreground">
              Ad data needs the dashboard service account granted{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">BigQuery Data Viewer</code>{" "}
              on the{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">bolt_g_ads_data</code>{" "}
              dataset. Once granted, spend, conversions, CPA and % of revenue on ads appear here.
            </p>
          ) : ads.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No ad spend recorded for {label.toLowerCase()}.
            </p>
          ) : (
            <MarketingCard
              // rangeKeyParts, not `range`: a RangeSpec object stringifies to "[object Object]",
              // so the key never changed on a range switch and the client component kept its
              // stale conversion-filter state instead of re-applying the rentals-only default.
              key={`${portfolio}:${rangeKeyParts(range).join(":")}`}
              spendByChannel={ads}
              conversionRows={conversionRows}
              revenue={kpis.revenue}
            />
          )}
        </CardContent>
      </Card>

      {multiFacility && (
        <Card>
          <CardHeader>
            <CardTitle>By facility</CardTitle>
            <CardDescription>
              Unit occupancy (latest) · revenue &amp; flows for {label.toLowerCase()} · click a
              column to sort
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PerFacilityTable rows={facilityRows} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Pricing group status</CardTitle>
          <CardDescription>
            Total / occupied / available / unavailable per pricing tier · latest snapshot ·
            sorted worst-occupancy first
            {multiFacility ? " · select one or more facilities to drill in" : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PricingGroupTable
            rows={pricingRows}
            facilities={facilityNames}
            multiFacility={multiFacility}
          />
        </CardContent>
      </Card>
    </div>
  );
}
