"use client";

import { useEffect, useRef } from "react";
import { track } from "@/lib/analytics";

/**
 * Records that a card was rendered, and optionally that it was actually seen.
 *
 * `event` fires once on mount — that only means "this was in the DOM", not that a human looked
 * at it. Pass `visibleEvent` to also get a real engagement signal: it fires when this component
 * has been inside the viewport continuously for `dwellMs`.
 *
 * PLACEMENT MATTERS. This renders a zero-size sentinel and observes it at threshold 0, so put it
 * at the END of the card you're measuring — then "visible" means the reader scrolled to the
 * bottom of the card and stayed there, which is the signal worth having. Observing the card box
 * itself at a 0.5 threshold would never fire for a card taller than the viewport.
 */
export function TrackOnView({
  event,
  visibleEvent,
  props,
  dwellMs = 2000,
}: {
  event: string;
  visibleEvent?: string;
  props?: Record<string, unknown>;
  dwellMs?: number;
}) {
  const fired = useRef(false);
  const visibleFired = useRef(false);
  const sentinel = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    // useRef guard, not just the empty dep array: React 18 StrictMode double-mounts in dev.
    if (fired.current) return;
    fired.current = true;
    track(event, props);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = sentinel.current;
    if (!visibleEvent || !el || visibleFired.current) return;
    if (typeof IntersectionObserver === "undefined") return; // jsdom / very old browsers

    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry?.isIntersecting) {
        timer = setTimeout(() => {
          if (visibleFired.current) return;
          visibleFired.current = true;
          track(visibleEvent, props);
          observer.disconnect();
        }, dwellMs);
      } else if (timer) {
        // Scrolled away before the dwell elapsed — this doesn't count as read.
        clearTimeout(timer);
        timer = undefined;
      }
    });
    observer.observe(el);

    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleEvent, dwellMs]);

  return <span ref={sentinel} aria-hidden className="block h-0 w-0" />;
}
