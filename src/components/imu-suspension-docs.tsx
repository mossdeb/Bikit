"use client";

import type { ComponentType } from "react";
import {
  Activity,
  ArrowDownToLine,
  ChevronsDown,
  Repeat2,
  Waves,
} from "lucide-react";
import { ImuDocsDialog } from "@/components/imu-setup-docs";
import { useProDict, useProLocale } from "@/components/pro-locale";
import { proNumber } from "@/lib/i18n/pro";
import type { SuspensionDocLimits } from "@/lib/i18n/pro/suspension";
import {
  DEEP_DIVE_PCT,
  LOW_RIDE_PCT,
  MANY_BOTTOMS,
  MIN_PACKED_RUNS,
  MIN_BRAKINGS,
  MIN_STILL_SECONDS,
  type BehaviourKey,
} from "@/lib/imu/suspension-advice";
import {
  BOTTOM_PCT,
  LARGE_HIT_PCT,
  HIGH_CHATTER_G,
  IMPACT_G,
  LIMITS,
  LOW_SPEED_MPS,
  SEQUENCE_GAP_MS,
  SEQUENCE_MIN_PEAKS,
  ZERO_INVALID_MM,
  ZERO_VALID_MM,
  type SuspensionSide,
} from "@/lib/imu/suspension-analysis";

/** The marks the cards wear. */
export const BEHAVIOUR_ICONS: Record<
  BehaviourKey,
  ComponentType<{ className?: string }>
> = {
  support: ArrowDownToLine,
  impacts: Activity,
  vibrations: Waves,
  recovery: Repeat2,
  braking: ChevronsDown,
};

const GRID = "mt-6 grid gap-x-10 gap-y-9 md:grid-cols-2 xl:grid-cols-3";
const TEXT = "mt-1 space-y-3 text-sm leading-relaxed text-foreground/80";

/** "Documentação" on the session's Suspensão tab (by request, 2026-12-25,
 * the setups page's button and popup): what each card reads, with the limits
 * the analysis itself applies to this end. */
export function ImuSuspensionDocs({ side }: { side: SuspensionSide }) {
  const t = useProDict().suspension;
  const locale = useProLocale();
  const words = t.docs;
  const n = (value: number) =>
    proNumber(value, locale, Number.isInteger(value) ? 0 : 1);
  const limits: SuspensionDocLimits = {
    bottomPct: n(BOTTOM_PCT),
    manyBottoms: n(MANY_BOTTOMS),
    lowRidePct: n(LOW_RIDE_PCT),
    impactG: n(IMPACT_G),
    stillMm: n(LIMITS[side].still),
    chatterG: n(HIGH_CHATTER_G),
    stillSeconds: n(MIN_STILL_SECONDS),
    largeHitPct: n(LARGE_HIT_PCT),
    packedRuns: n(MIN_PACKED_RUNS),
    minBrakings: n(MIN_BRAKINGS),
    deepDivePct: n(DEEP_DIVE_PCT),
    zeroValidMm: n(ZERO_VALID_MM),
    zeroInvalidMm: n(ZERO_INVALID_MM),
    lowSpeed: n(LOW_SPEED_MPS),
    minPeaks: n(SEQUENCE_MIN_PEAKS),
    gapS: n(SEQUENCE_GAP_MS / 1000),
  };
  const signals: { key: BehaviourKey; paragraphs: string[] }[] = [
    { key: "support", paragraphs: words.support(side, limits) },
    { key: "impacts", paragraphs: words.impacts(side, limits) },
    { key: "vibrations", paragraphs: words.vibrations(side, limits) },
    { key: "recovery", paragraphs: words.recovery(side, limits) },
    // Only the fork's card reads the braking.
    ...(side === "fork"
      ? [{ key: "braking" as const, paragraphs: words.braking(limits) }]
      : []),
  ];
  return (
    <ImuDocsDialog words={words}>
      <section className="mt-10">
        <Heading {...words.signals} />
        <div className={GRID}>
          {signals.map(({ key, paragraphs }) => {
            const Icon = BEHAVIOUR_ICONS[key];
            return (
              <article key={key} className="max-w-[440px]">
                <span className="flex size-[56px] items-center justify-center rounded-[12px] border border-border bg-muted/40">
                  <Icon className="size-7" />
                </span>
                <h3 className="mt-3 text-[18px] leading-tight font-semibold">
                  {t.behaviour[key]}
                </h3>
                <div className={TEXT}>
                  {paragraphs.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </section>
      {[words.numbers, words.charts].map((section) => (
        <section key={section.title} className="mt-14">
          <Heading title={section.title} subtitle={section.subtitle} />
          <div className={GRID}>
            {section.entries(side, limits).map((entry) => (
              <article key={entry.title} className="max-w-[440px]">
                <h3 className="text-[18px] leading-tight font-semibold">
                  {entry.title}
                </h3>
                <p className={TEXT}>{entry.text}</p>
              </article>
            ))}
          </div>
        </section>
      ))}
      <section className="mt-14">
        <Heading title={words.advice.title} subtitle={words.advice.subtitle} />
        <div className="mt-4 max-w-[920px] space-y-2 text-sm leading-relaxed text-foreground/80">
          {words.advice.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </section>
    </ImuDocsDialog>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <>
      <h2 className="text-2xl leading-tight font-semibold">{title}</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
    </>
  );
}
