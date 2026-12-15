import { cn } from "@/lib/utils";

/** The legal line under every page (by request, 2026-10-29). Not
 * translated: it names the patent application as filed. */
export const PATENT_LINE =
  "Patent Pending · Portugal · INPI Request No. 20262008502041";
export const LEGAL_LINE = `© 2026 BIKIT · ${PATENT_LINE}`;
export const RIGHTS_LINE = "© 2026 BIKIT. All rights reserved.";

/** The patent line as a quiet pill (by request, 2026-10-29): "Patent
 * Pending" in bold. It stood in the Pro header beside the theme toggle
 * until 2026-12-15, when it moved down to be the footer itself. */
function PatentPill() {
  return (
    <span className="inline-block rounded-full border border-border px-3 py-1 text-xs text-foreground">
      <strong className="font-semibold">Patent Pending</strong>
      {PATENT_LINE.slice("Patent Pending".length)}
    </span>
  );
}

/** The legal line under every page: the pill the Pro header used to carry,
 * centred (by request, 2026-12-15 — the same design, nothing added). */
export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer className={cn("pt-10 text-center", className)}>
      <PatentPill />
      {/* The copyright under it (by request, 2026-12-15), in the words the
          confidentiality notice already uses — English, like the patent
          line, so the two legal lines read as one. */}
      <p className="mt-2 text-xs text-muted-foreground">{RIGHTS_LINE}</p>
    </footer>
  );
}
