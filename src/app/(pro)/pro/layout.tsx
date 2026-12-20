import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getDictionary, localeFromMetadata } from "@/lib/i18n";
import { hasLabAccess, isAccessExpired, isAdmin } from "@/lib/lab-access";
import { BETA_PATH } from "@/lib/areas";
import { ProSidebar, ProMobileNav } from "@/components/pro-nav";
import { BikitLockup } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/user-menu";
import { HeaderBackButton } from "@/components/header-back-button";
import { AppHeader } from "@/components/app-header";
import { AdminUiProvider, AdminUiToggle } from "@/components/admin-ui";
import { AppMain } from "@/components/app-main";
import { ImuLabTexture } from "@/components/imu-lab-texture";
import { ToastProvider, Toaster } from "@/components/ui/toast";
import { ActivityRecorder } from "@/components/activity-recorder";
import { PrivacyNoticeBanner } from "@/components/privacy-notice-banner";
import { PRIVACY_NOTICE_ID, PRIVACY_NOTICE_TEXT } from "@/lib/privacy-notice";
import { ProLocaleProvider } from "@/components/pro-locale";
import { WelcomeOnSignIn } from "@/components/welcome-splash";
import { WELCOME_COOKIE, welcomeKindFromCookie } from "@/lib/welcome";

/**
 * Bikit Pro's shell (2026-09-23): the same account as the app, a
 * different area with its own rail, phone bar, lockup and ground. Decided
 * against a second login: the sessions point at the account's bikes, the
 * setups at their dampers and the rider at the account, and a separate
 * identity would cut every one of those threads. What is separate is the
 * product — its door, its navigation, its home — not who is at the door.
 *
 * Gated as every page under it is (hasLabAccess → notFound): to an
 * account that may not see this, the area does not exist. The pages keep
 * their own check as well, because a server action or a link can reach
 * them without passing through here.
 *
 * The lab's dot texture is mounted once here rather than page by page —
 * its class is toggled on mount, and two mounts would take it off when
 * one page left.
 */
export default async function ProLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;
  if (!user) redirect("/login");
  if (!hasLabAccess(user.email as string | undefined)) notFound();
  // A beta that has ended (2026-11-10): the beta's page says so.
  if (isAccessExpired(user)) redirect(BETA_PATH);

  const locale = localeFromMetadata(user.user_metadata);
  const dict = getDictionary(locale);
  // The privacy update, told once (src/lib/privacy-notice.ts).
  const { data: privacySeen } = await supabase
    .from("notice_acceptances")
    .select("notice")
    .eq("user_id", user.sub as string)
    .eq("notice", PRIVACY_NOTICE_ID)
    .maybeSingle();

  const admin = isAdmin(user.email as string | undefined);
  // A sign-in just happened: the welcome plays over the page, once
  // (src/lib/welcome.ts).
  const welcome = welcomeKindFromCookie(
    (await cookies()).get(WELCOME_COOKIE)?.value,
  );
  return (
    <ProLocaleProvider locale={locale}>
      {/* The Admin view's switch and the bits it shows (2026-11-23). */}
      <AdminUiProvider isAdmin={admin}>
      <ToastProvider>
        {/* Counts the pages this account opens (2026-11-09). */}
        <ActivityRecorder />
        {!privacySeen && (
          <PrivacyNoticeBanner text={PRIVACY_NOTICE_TEXT[locale]} />
        )}
        <ImuLabTexture />
        {/* `data-app-shell`: the element that paints the background, which
          the texture's rule in globals.css reaches. */}
        <div data-app-shell className="flex min-h-dvh bg-background">
          <ProSidebar />
          {/* Up to 1920 px (by request, 2026-11-12; 1600 before). */}
          <div className="mx-auto flex w-full max-w-[1920px] min-w-0 flex-1 flex-col">
            <AppHeader>
              <HeaderBackButton />
              <BikitLockup pro className="h-8 w-auto sm:hidden" />
              <div className="hidden items-center gap-3 sm:flex">
                <AdminUiToggle />
                <ThemeToggle />
                <UserMenu
                  name={user.user_metadata?.full_name}
                  email={user.email as string}
                  common={dict.common}
                  settingsHref="/pro/definicoes"
                  showAdmin={admin}
                />
              </div>
            </AppHeader>
            <AppMain>{children}</AppMain>
          </div>
          <ProMobileNav />
        </div>
        <Toaster />
        <WelcomeOnSignIn kind={welcome} />
      </ToastProvider>
      </AdminUiProvider>
    </ProLocaleProvider>
  );
}
