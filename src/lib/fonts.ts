import localFont from "next/font/local";

/**
 * Anek Latin from the project's own file (2026-12-20), not
 * next/font/google: Vercel's build kept failing to fetch Google's fonts
 * ("next/font/google queries have exactly one entry") — twice in one
 * deploy that morning. The file is Google's own latin subset, variable
 * 100–800 (v11, SIL Open Font License), the one the build used to
 * download and preload, so the pages look the same and visitors still
 * never reach Google. Letters past the latin subset (ł, ő, č…) take the
 * fallback, as Google's latin-ext file is not kept.
 */
export const anekLatin = localFont({
  src: "./fonts-files/anek-latin-latin-variable.woff2",
  weight: "100 800",
  style: "normal",
  display: "swap",
  variable: "--font-sans",
  fallback: ["system-ui", "Arial", "sans-serif"],
});
