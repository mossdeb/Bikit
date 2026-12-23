import { cn } from "@/lib/utils";

/**
 * The brand marks, all of them, drawn from ONE set of paths.
 *
 * They used to disagree. The regular lockup was assembled at the usage — a
 * `bg-primary` tile with a rounded corner picked by hand, and the word "Bikit"
 * SET IN ANEK LATIN beside it — while the PRO lockup was the supplied
 * artwork. So the two differed in the wordmark's own letterforms, in the
 * glyph's size inside its tile, and in the tile's proportions. Side by side on
 * the same screen (the rail says one, the lab header the other) that reads as
 * two logos, not one brand.
 *
 * Now the artwork is the only source: the regular lockup IS the PRO one
 * cropped before the chip — same tile, same glyph, same letters at the same x
 * — and the mark alone is that tile lifted out of it. The three cannot drift
 * apart again, because there is only one copy to change.
 *
 * Colour: black and white, no mint (by request, 2026-11-10). The tile, the
 * word and the PRO chip's plate ride `currentColor` — near-black on a light
 * surface, the foreground on a dark one, white on the rail — and the glyph
 * and the chip's letters are cut out of them in the opposite ink.
 */

/** The tile, in its own 102-square box. */
export const TILE_PATH =
  "M0 25.5C0 11.4167 11.4167 0 25.5 0H76.5C90.5833 0 102 11.4167 102 25.5V76.5C102 90.5833 90.5833 102 76.5 102H25.5C11.4167 102 0 90.5833 0 76.5V25.5Z";
/** The two halves of the glyph, in the tile's coordinates. */
export const GLYPH_TOP_PATH =
  "M64.6551 37.3452V22.0775L54.0352 15.9461C52.1571 14.8618 49.8433 14.8618 47.9652 15.9461L22.16 30.8446C20.2819 31.929 19.125 33.9329 19.125 36.1015V64.6549H37.3453V37.3452H64.6551Z";
export const GLYPH_BOTTOM_PATH =
  "M64.6556 37.3454V64.6551H37.3457V79.9227L47.9657 86.0541C49.8437 87.1384 52.1576 87.1384 54.0356 86.0541L79.8405 71.1556C81.7185 70.0713 82.8754 68.0674 82.8754 65.8987V37.3454H64.6556Z";
/** "Bikit", drawn — not set. Starts at x=143.7 in the lockup's box. */
export const WORD_PATH =
  "M143.725 69.5V62.4142H153.393C155.114 62.4142 156.338 62.0891 157.065 61.4388C157.811 60.7886 158.184 59.8132 158.184 58.5127V58.025C158.184 56.7245 157.811 55.7491 157.065 55.0989C156.338 54.4295 155.085 54.0948 153.307 54.0948H143.582V47.5541H153.077C154.741 47.5541 155.917 47.2289 156.606 46.5787C157.294 45.9284 157.639 44.9817 157.639 43.7386V43.4517C157.639 42.2277 157.294 41.3097 156.606 40.6977C155.917 40.0666 154.741 39.7511 153.077 39.7511H143.553V32.8374H154.024C158.461 32.8374 161.645 33.5832 163.577 35.075C165.508 36.5476 166.474 38.7279 166.474 41.6157V42.0461C166.474 44.2263 165.901 45.9189 164.753 47.1237C163.625 48.3286 161.846 49.0076 159.417 49.1606V49.4761C162.114 49.8395 164.084 50.7479 165.327 52.2014C166.57 53.6549 167.191 55.6917 167.191 58.3119V59.0864C167.191 62.5289 166.178 65.1299 164.151 66.8894C162.142 68.6298 158.92 69.5 154.483 69.5H143.725ZM137.328 69.5V32.8374H145.934V69.5H137.328ZM171.974 69.5V41.3002H180.752V69.5H171.974ZM176.363 38.6322C174.718 38.6322 173.523 38.2593 172.777 37.5134C172.031 36.7484 171.658 35.7252 171.658 34.4439V34.2431C171.658 32.9617 172.031 31.9481 172.777 31.2022C173.523 30.4563 174.718 30.0834 176.363 30.0834C177.969 30.0834 179.146 30.4563 179.891 31.2022C180.656 31.9481 181.039 32.9617 181.039 34.2431V34.4439C181.039 35.7444 180.656 36.7676 179.891 37.5134C179.146 38.2593 177.969 38.6322 176.363 38.6322ZM204.583 69.5L196.264 57.3365H193.969V52.1727H196.264L204.354 41.3002H214.423L203.694 55.2997V53.6358L214.825 69.5H204.583ZM186.625 69.5V31.6038H195.346V69.5H186.625ZM217.75 69.5V41.3002H226.529V69.5H217.75ZM222.14 38.6322C220.495 38.6322 219.3 38.2593 218.554 37.5134C217.808 36.7484 217.435 35.7252 217.435 34.4439V34.2431C217.435 32.9617 217.808 31.9481 218.554 31.2022C219.3 30.4563 220.495 30.0834 222.14 30.0834C223.746 30.0834 224.922 30.4563 225.668 31.2022C226.433 31.9481 226.816 32.9617 226.816 34.2431V34.4439C226.816 35.7444 226.433 36.7676 225.668 37.5134C224.922 38.2593 223.746 38.6322 222.14 38.6322ZM243.676 70.1311C241.171 70.1311 239.172 69.7582 237.68 69.0123C236.208 68.2473 235.146 67.1094 234.496 65.5985C233.846 64.0876 233.521 62.2229 233.521 60.0044V44.255H242.242V58.5987C242.242 59.9757 242.548 60.9894 243.16 61.6396C243.791 62.2707 244.957 62.5863 246.659 62.5863C247.597 62.5863 248.524 62.4811 249.442 62.2707C250.36 62.0604 251.192 61.7926 251.938 61.4675L251.192 68.7254C250.217 69.1462 249.088 69.4809 247.807 69.7295C246.545 69.9973 245.168 70.1311 243.676 70.1311ZM229.734 48.2999V41.4149H251.68L250.905 48.2999H229.734ZM233.635 42.0461L233.607 34.7594L242.299 33.9275L241.983 42.0461H233.635Z";
/** The PRO chip: its plate, then the letters cut into it. */
const CHIP_TYPE_PATH =
  "M280.371 55.7299V52.3816H287.491C289.105 52.3816 290.274 51.9849 291.001 51.1915C291.74 50.3846 292.11 49.2685 292.11 47.8431V46.0882C292.11 44.6225 291.747 43.4996 291.021 42.7197C290.295 41.9398 289.131 41.5498 287.531 41.5498H280.35V38.2216H287.612C290.57 38.2216 292.729 38.9074 294.087 40.279C295.458 41.6372 296.144 43.54 296.144 45.9874V47.944C296.144 50.3914 295.458 52.3009 294.087 53.6725C292.715 55.0441 290.55 55.7299 287.592 55.7299H280.371ZM277.708 64V38.2216H281.682V53.3699L281.702 55.1853V64H277.708ZM315.463 64L314.777 58.7757C314.656 57.821 314.441 57.0074 314.132 56.3351C313.836 55.6492 313.372 55.1181 312.74 54.7416C312.108 54.365 311.227 54.1768 310.098 54.1768L303.381 54.1566V50.9696L310.521 50.9494C312.175 50.9494 313.359 50.5527 314.071 49.7593C314.784 48.966 315.14 47.8633 315.14 46.4513V45.8865C315.14 44.5015 314.777 43.4324 314.051 42.6794C313.325 41.9263 312.122 41.5498 310.441 41.5498H303.3V38.2216H311.005C313.87 38.2216 315.954 38.8334 317.258 40.0571C318.576 41.2808 319.235 42.9886 319.235 45.1806V45.826C319.235 47.4531 318.859 48.7844 318.106 49.8199C317.366 50.8553 316.122 51.5075 314.374 51.7764V52.3009L312.68 51.7159C314.172 51.8235 315.322 52.1462 316.129 52.6841C316.949 53.222 317.548 53.9616 317.924 54.9029C318.301 55.8442 318.59 56.9873 318.791 58.332L319.659 64H315.463ZM300.597 64V38.2216H304.571V52.079L304.591 53.5918V64H300.597ZM333.418 64.5244C330.056 64.5244 327.501 63.61 325.753 61.7812C324.018 59.9524 323.151 57.3369 323.151 53.9347V48.2667C323.151 44.878 324.018 42.2692 325.753 40.4404C327.501 38.6116 330.056 37.6971 333.418 37.6971C336.779 37.6971 339.328 38.6116 341.062 40.4404C342.81 42.2692 343.685 44.878 343.685 48.2667V53.9347C343.685 57.3369 342.81 59.9524 341.062 61.7812C339.328 63.61 336.779 64.5244 333.418 64.5244ZM333.418 61.1559C335.462 61.1559 336.994 60.5441 338.016 59.3204C339.052 58.0832 339.57 56.3418 339.57 54.0961V48.1053C339.57 45.8462 339.052 44.1115 338.016 42.9012C336.994 41.6775 335.462 41.0657 333.418 41.0657C331.374 41.0657 329.834 41.6775 328.798 42.9012C327.776 44.1115 327.265 45.8462 327.265 48.1053V54.0961C327.265 56.3418 327.776 58.0832 328.798 59.3204C329.834 60.5441 331.374 61.1559 333.418 61.1559Z";

const NEAR_BLACK = "#101014";

/** The ink cut out of the tile and the chip: white on the near-black of a
 * light page, near-black on a light tile — the dark theme's foreground or
 * the rail's white. */
const CUT_CLASS = "fill-white dark:fill-[#101014]";

/**
 * The glyph alone, no tile — for the places that want the shape as an icon
 * (the maintenance timeline's own mark). It takes `currentColor`, because
 * there it IS type-coloured rather than brand-coloured.
 */
export function LogoIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="19.125 15.13 63.75 71.74"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path d={GLYPH_TOP_PATH} fill="currentColor" />
      <path d={GLYPH_BOTTOM_PATH} fill="currentColor" />
    </svg>
  );
}

/**
 * The mark: the mint tile with the glyph in it, exactly as the lockup draws
 * them. An SVG and not a `div` with a background: the corner radius, the
 * glyph's size inside the tile and the optical centring are all the
 * artwork's, and a hand-built tile had already drifted from them.
 */
export function LogoMark({
  className,
  onDark = false,
}: {
  className?: string;
  /** On the rail, dark in both themes: a white tile. */
  onDark?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 102 102"
      fill="none"
      className={cn(
        "size-10 shrink-0",
        onDark ? "text-white" : "text-[#101014] dark:text-foreground",
        className,
      )}
      aria-hidden="true"
    >
      <path d={TILE_PATH} fill="currentColor" />
      {onDark ? (
        <>
          <path d={GLYPH_TOP_PATH} fill={NEAR_BLACK} />
          <path d={GLYPH_BOTTOM_PATH} fill={NEAR_BLACK} />
        </>
      ) : (
        <>
          <path d={GLYPH_TOP_PATH} className={CUT_CLASS} />
          <path d={GLYPH_BOTTOM_PATH} className={CUT_CLASS} />
        </>
      )}
    </svg>
  );
}

/**
 * The full lockup — mark and word, and the PRO chip when it is asked for.
 *
 * `pro` only widens the box and adds the chip: everything left of x=254 is
 * the same drawing in both, so the regular lockup cannot end up a different
 * logo from the PRO one.
 *
 * `onDark` is for a surface that is dark in BOTH themes — the rail, which is
 * `--sidebar` either way. There the theme-following word would be near-black
 * on near-black in the light theme, and the chip's black plate would stop
 * reading as a plate; the variant turns the word white and inverts the chip.
 */
export function BikitLockup({
  className,
  pro = false,
  onDark = false,
}: {
  className?: string;
  pro?: boolean;
  onDark?: boolean;
}) {
  // What is cut out of the tile and the chip: near-black on the rail's
  // white, otherwise the opposite of the theme's ink.
  const cut = onDark ? { fill: NEAR_BLACK } : { className: CUT_CLASS };
  return (
    <svg
      viewBox={pro ? "0 0 356 102" : "0 0 254.3 102"}
      fill="none"
      className={cn(
        onDark ? "text-white" : "text-[#101014] dark:text-foreground",
        className,
      )}
      aria-label={pro ? "Bikit Pro" : "Bikit"}
      role="img"
    >
      <path d={TILE_PATH} fill="currentColor" />
      <path d={GLYPH_TOP_PATH} {...cut} />
      <path d={GLYPH_BOTTOM_PATH} {...cut} />
      <path d={WORD_PATH} fill="currentColor" />
      {pro && (
        <>
          <rect
            x="265"
            y="25.3438"
            width="90.6875"
            height="51.3125"
            rx="15.4688"
            fill="currentColor"
          />
          <path d={CHIP_TYPE_PATH} {...cut} />
        </>
      )}
    </svg>
  );
}
