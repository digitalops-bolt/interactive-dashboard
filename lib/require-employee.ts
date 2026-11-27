import "server-only";
import { redirect } from "next/navigation";
import type { User } from "@clerk/nextjs/server";
import { AUTH_ENABLED } from "@/lib/auth";
import { employeeRole } from "@/lib/authz";
import { getCurrentUser } from "@/lib/current-user";
import type { Role } from "@/lib/roles";

// Server-side authorization guards — defense in depth behind middleware.ts. Every dashboard page
// and server action calls one of these FIRST, before any BigQuery/Claude work, because:
//  - layouts don't re-run on client navigations, so a layout-only check can be skipped;
//  - server actions are plain POST endpoints that never pass through the layout.
// With auth off (local dev without Clerk keys) everyone is treated as admin, as before.

type Guarded = { user: User | null; role: Role };

async function resolve(allowedRoles?: Role[]): Promise<Guarded | null> {
  if (!AUTH_ENABLED) return { user: null, role: "admin" };
  const user = await getCurrentUser();
  const role = employeeRole(user);
  if (!role) return null;
  if (allowedRoles && !allowedRoles.includes(role)) return null;
  return { user, role };
}

/** For pages/layouts: returns the user + role, or redirects to /access-denied. */
export async function requireEmployee(allowedRoles?: Role[]): Promise<Guarded> {
  const g = await resolve(allowedRoles);
  if (!g) redirect("/access-denied");
  return g;
}

/** For server actions / API routes: returns the user + role, or throws. */
export async function assertEmployee(allowedRoles?: Role[]): Promise<Guarded> {
  const g = await resolve(allowedRoles);
  if (!g) throw new Error("Not authorized");
  return g;
}
