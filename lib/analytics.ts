"use client";

import posthog from "posthog-js";

function loaded() {
  return (posthog as unknown as { __loaded?: boolean }).__loaded === true;
}

/**
 * Events captured before posthog.init() has run.
 *
 * PostHogProvider initialises PostHog inside an effect at the root of the tree, but React runs
 * effects BOTTOM-UP — so a mount-time track() from any descendant (TrackOnView, for one) fired
 * before init, saw __loaded === false, and was dropped silently with no queue and no warning.
 * Hard page loads are the dominant entry path (`/` redirects to /overview, and so does Clerk
 * sign-in), so impression events were effectively only recorded on soft navigation. Any
 * "nobody looks at this" reading taken before this fix is unsafe.
 *
 * Queue instead, and flush once init has run.
 */
type QueuedEvent = { event: string; props?: Record<string, unknown> };
const queue: QueuedEvent[] = [];
/** Bounded so a deployment with no PostHog key can't grow this without limit. */
const QUEUE_LIMIT = 100;

/**
 * Safe event capture: buffers until PostHog is initialized, and no-ops entirely when
 * NEXT_PUBLIC_POSTHOG_KEY is unset (the queue simply fills to QUEUE_LIMIT and stops).
 * Use for product events like range_changed, portfolio_opened, etc.
 */
export function track(event: string, props?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  if (loaded()) {
    posthog.capture(event, props);
    return;
  }
  if (queue.length < QUEUE_LIMIT) queue.push({ event, props });
}

/**
 * Drains anything track() buffered before init. Called from posthog.init's `loaded` callback.
 * Buffered events land on the anonymous distinct_id; the subsequent identify() links them to the
 * person, so per-person attribution survives even though the distinct_id differs.
 *
 * Idempotent — the queue is emptied as it's read, so a second call is a no-op.
 */
export function flushQueuedEvents() {
  const pending = queue.splice(0, queue.length);
  for (const q of pending) posthog.capture(q.event, q.props);
}
