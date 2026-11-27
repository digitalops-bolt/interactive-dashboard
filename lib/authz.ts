// Who counts as a Bolt Storage employee — the ONE rule, shared by middleware (edge) and the
// server-side page/action guards in lib/require-employee.ts. No `server-only` import so the
// edge middleware can use it; it holds no secrets.
//
// An employee = a VERIFIED primary email on the company domain (or in the ALLOWED_EMAILS
// allowlist) AND a valid role in publicMetadata (set only by an admin / invitation).

import { ALLOWED_EMAIL_DOMAIN } from "@/lib/auth";
import { getRole, type Role } from "@/lib/roles";

/** Company domain, or an exact address listed in ALLOWED_EMAILS (comma-separated). */
export function isAllowedEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  const allow = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return e.endsWith("@" + ALLOWED_EMAIL_DOMAIN.trim().toLowerCase()) || allow.includes(e);
}

/** Structural subset of Clerk's User, so this file needs no Clerk import. */
type UserLike = {
  primaryEmailAddressId?: string | null;
  emailAddresses?: {
    id: string;
    emailAddress: string;
    verification?: { status?: string | null } | null;
  }[];
  publicMetadata?: Record<string, unknown> | null;
};

/** The user's primary email, only if Clerk has verified it. Secondary addresses never count. */
export function verifiedPrimaryEmail(user: UserLike | null | undefined): string | null {
  const primary = user?.emailAddresses?.find((e) => e.id === user.primaryEmailAddressId);
  return primary && primary.verification?.status === "verified" ? primary.emailAddress : null;
}

/** Role if this user is an employee, else null. */
export function employeeRole(user: UserLike | null | undefined): Role | null {
  if (!isAllowedEmail(verifiedPrimaryEmail(user))) return null;
  return getRole(user);
}
