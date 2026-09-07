"use client";

import { useTransition } from "react";
import { Loader2 } from "lucide-react";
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

  return (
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
          ? "Parking excluded — storage units only. Revenue and move-ins always include parking (no unit-type breakdown in that data)."
          : "Exclude parking spaces from unit occupancy. Affects occupancy only."
      }
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60",
        excluded
          ? "border-primary bg-primary/10 text-foreground"
          : "border-input bg-background text-muted-foreground hover:border-ring hover:bg-accent",
      )}
    >
      {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
      {excluded ? "Excl. parking" : "Incl. parking"}
    </button>
  );
}
