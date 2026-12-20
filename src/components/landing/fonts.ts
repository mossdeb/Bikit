import localFont from "next/font/local";

/**
 * All three faces come from the project's own files: Roboto since
 * 2026-11-08 (below), Exo and Anek Latin since 2026-12-20, after Google's
 * fetch failed Vercel's build again. Each file is Google's latin subset of
 * the variable font (SIL Open Font License), the bytes the build used to
 * download.
 */
export const landingHeadingFont = localFont({
  // Exo v25, variable 100–900; the landing uses 600–800.
  src: "./fonts/exo-latin-variable.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  variable: "--font-landing-heading",
  fallback: ["system-ui", "Arial", "sans-serif"],
});

/**
 * Roboto from the project's own file (2026-11-08), not next/font/google:
 * twice in one morning Vercel's build failed fetching it from Google
 * ("next/font/google queries have exactly one entry") while Exo and Anek
 * loaded. The file is Google's own latin subset, variable 400–700 (v51,
 * SIL Open Font License) — the same bytes the build used to download, so
 * the pages look the same and visitors still never reach Google.
 */
export const landingBodyFont = localFont({
  src: "./fonts/roboto-latin-variable.woff2",
  weight: "400 700",
  style: "normal",
  display: "swap",
  variable: "--font-landing-body",
  fallback: ["system-ui", "Arial", "sans-serif"],
});

/** The hero's lockup and title (Landing V3). */
export const landingDisplayFont = localFont({
  // The app's own Anek Latin file (src/lib/fonts.ts), variable 100–800.
  src: "../../lib/fonts-files/anek-latin-latin-variable.woff2",
  weight: "100 800",
  style: "normal",
  display: "swap",
  variable: "--font-landing-display",
  fallback: ["system-ui", "Arial", "sans-serif"],
});
