import { NextResponse, type NextRequest } from "next/server";
import { clerkClient, clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { employeeRole, isAllowedEmail } from "@/lib/authz";
import { getRole } from "@/lib/roles";

const isPublicRoute = createRouteMatcher([
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/access-denied",
  // Machine-to-machine: self-authenticates with BRIEFING_WEBHOOK_SECRET (see the route).
  "/api/briefing(.*)",
]);

// Session-token claims added in Clerk Dashboard → Sessions → Customize session token:
//   { "email": "{{user.primary_email_address}}", "role": "{{user.public_metadata.role}}" }
// With them, the employee check costs no network call. Without them (claims absent) we fall
// back to one Clerk Backend API lookup per request — correct, just slower.
type EmployeeClaims = { email?: string | null; role?: string | null };

async function isEmployee(userId: string, claims: unknown): Promise<boolean> {
  const c = (claims ?? {}) as EmployeeClaims;
  if (typeof c.email === "string" && c.email) {
    return isAllowedEmail(c.email) && getRole({ publicMetadata: { role: c.role } }) !== null;
  }
  const user = await (await clerkClient()).users.getUser(userId);
  return employeeRole(user) !== null;
}

function forbidden(req: NextRequest) {
  return req.nextUrl.pathname.startsWith("/api/")
    ? NextResponse.json({ error: "Forbidden" }, { status: 403 })
    : NextResponse.rewrite(new URL("/access-denied", req.url), { status: 403 });
}

// With Clerk keys present, every non-public route requires (1) a signed-in user and (2) that the
// user is a Bolt Storage employee: verified company-domain (or ALLOWED_EMAILS) primary email plus
// an admin-assigned role. Anyone else gets 403 here, before any page code or BigQuery query runs.
// Pages and server actions re-check via lib/require-employee.ts (defense in depth).
//
// Without keys: in development we pass through (so the app is runnable before Clerk is set up),
// but in PRODUCTION we FAIL CLOSED — refuse every request — so a missing/typo'd Clerk key can
// never silently expose the financial dashboard to the public.
const handler = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
  ? clerkMiddleware(async (auth, req) => {
      if (isPublicRoute(req)) return;
      const { userId, sessionClaims } = await auth.protect();
      try {
        if (!(await isEmployee(userId, sessionClaims))) return forbidden(req);
      } catch (e) {
        // Clerk lookup failed — fail closed rather than let the request through.
        console.error("Employee check failed:", e);
        return new NextResponse("Authorization check unavailable. Try again shortly.", {
          status: 503,
        });
      }
    })
  : () =>
      process.env.NODE_ENV === "production"
        ? new NextResponse(
            "Authentication is not configured. Set the Clerk keys before serving this app.",
            { status: 503 },
          )
        : NextResponse.next();

export default handler;

export const config = {
  matcher: [
    // Skip Next internals and static assets; run on everything else.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpg|jpeg|gif|svg|png|ico|webp|woff2?|ttf|map)).*)",
    // Always run on API routes.
    "/(api|trpc)(.*)",
  ],
};
