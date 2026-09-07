"use client";

import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { track } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/**
 * Toggles `?parking=excl`, which filters occupancy to storage units only.
 *
 * The default (include parking) DELETES the param rather than writing it, keeping URLs clean and
 * — because parkingKeyParts() returns [] for the default — leaving existing cache keys untouched.
 * Occupancy is the only metric this affects; revenue and move flows have no unit-type dimension.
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
      title="Occupancy only — revenue and move-ins have no parking breakdown"
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-semibold shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60",
        excluded
          ? "border-primary bg-primary/10 text-foreground"
          : "border-input bg-background text-muted-foreground hover:border-ring hover:bg-accent",
      )}
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      Exclude parking
    </button>
  );
}
