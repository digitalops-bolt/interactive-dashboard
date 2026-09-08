"use client";

import { useTransition } from "react";
import { Check, Loader2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { track } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/**
 * Toggles `?parking=excl`, which filters occupancy to storage units only.
 *
 * Rendered INSIDE the occupancy KPI card (via KpiCard's `action` slot) rather than in the page
 * header, because occupancy is the only metric it can affect — payments_daily and facility_daily
 * are facility-grain with no unit-type dimension, so revenue and move flows always include
 * parking. Putting it on the card it changes keeps that scope obvious.
 *
 * The default (include parking) DELETES the param rather than writing it, keeping URLs clean and
 * — because parkingKeyParts() returns [] for the default — leaving existing cache keys untouched.
 */
export function ParkingToggle({ excluded }: { excluded: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  function onToggle() {
    const next = !excluded;
    const sp = new URLSearchParams(params?.toString() ?? "");
    track("parking_filter_changed", { excluded: next });
    if (next) sp.set("parking", "excl");
    else sp.delete("parking");
    startTransition(() => {
      const qs = sp.toString();
      router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    });
  }

  // Lives in KpiCard's `control` slot — its own full-width row, so the caption fits. Beside the
  // card title there was only ~86px and both title and caption truncated.
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={onToggle}
        disabled={pending}
        role="switch"
        aria-checked={excluded}
        aria-busy={pending}
        aria-label="Exclude parking from unit occupancy"
        title={
          excluded
            ? "Parking excluded — storage units only. Revenue and move-ins always include parking (their source data has no unit-type breakdown)."
            : "Exclude parking spaces from unit occupancy. Affects occupancy only."
        }
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:opacity-60",
          excluded ? "bg-emerald-500" : "bg-input dark:bg-muted",
        )}
      >
        {/* Check appears in the space the knob vacates, as on a native iOS-style switch. */}
        <Check
          className={cn(
            "absolute left-1 top-1 h-3 w-3 text-white transition-opacity",
            excluded && !pending ? "opacity-100" : "opacity-0",
          )}
          strokeWidth={3}
        />
        <span
          className={cn(
            "absolute top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-white shadow-sm transition-transform",
            excluded ? "translate-x-[18px]" : "translate-x-0.5",
          )}
        >
          {pending ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin text-muted-foreground" />
          ) : null}
        </span>
      </button>
      <span className="whitespace-nowrap text-[10px] leading-none text-muted-foreground">
        {excluded ? "excl. parking" : "incl. parking"}
      </span>
    </div>
  );
}
