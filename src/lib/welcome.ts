import type { User } from "@supabase/supabase-js";

/**
 * The welcome animation's one-shot flag (2026-12-20): set by a sign-in
 * that succeeded (password, Google, an emailed link), read by the Pro's
 * layout, which plays the animation over the page, and cleared by the
 * page itself the moment it mounts — so a refresh, a later visit or a move
 * inside the app never sees it again.
 *
 * Readable by the page's script on purpose: the page is what clears it,
 * since a layout that renders cannot set cookies. It says nothing but "a
 * sign-in just happened" and whether it was the first. Ten minutes, so a sign-in that goes by the
 * confidentiality notice first still arrives with it.
 *
 * Its value is the greeting: "new" for an account's first sign-in
 * ("Welcome"), "back" for every one after ("Welcome back").
 */
export const WELCOME_COOKIE = "bikit_welcome";

export const WELCOME_COOKIE_OPTIONS = {
  httpOnly: false,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 600,
};

export type WelcomeKind = "new" | "back";

/** How close to this sign-in the account's creation or its email's
 * confirmation must be for this to be its first. */
const FIRST_SIGN_IN_WINDOW_MS = 2 * 60 * 1000;

/**
 * Which greeting a sign-in that just succeeded is owed, from the user the
 * sign-in returned — without a write anywhere. The first sign-in is the one
 * the account was made by (Google, where the account and the sign-in are
 * the same moment) or the one its email link confirmed (a password signup,
 * which signs in by that link); any other is a return.
 */
export function welcomeKindFor(user: User | null | undefined): WelcomeKind {
  const at = user?.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN;
  if (!user || Number.isNaN(at)) return "back";
  const near = (iso: string | undefined) =>
    !!iso && Math.abs(at - Date.parse(iso)) < FIRST_SIGN_IN_WINDOW_MS;
  return near(user.created_at) || near(user.email_confirmed_at)
    ? "new"
    : "back";
}

/** The cookie's value, read back: anything but "new" is a return. */
export function welcomeKindFromCookie(
  value: string | undefined,
): WelcomeKind | null {
  if (value === undefined) return null;
  return value === "new" ? "new" : "back";
}
