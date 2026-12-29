import React from "react";

/**
 * LOOP9 identity mark — Logo A "Loop Nine" (final, picked by Solomon
 * 2026-12-29; full kit in the logo-kit deliverable): an open ring whose
 * right side flows into a sweeping tail, reading as both a loop and a 9.
 * Numeral proportions + sweeping tail + flat diagonal terminal keep it
 * from reading as a lowercase "g". Deliberately abstract — no mascot,
 * no character. The same ring motif recurs as shift-state rings,
 * timelines and geofence circles across the product.
 *
 * Variants:
 * - "color": primary colours — navy ring, burnt-orange tail.
 *   For cream / white / sky grounds.
 * - "reversed": thinned cream ring + orange tail for navy grounds
 *   (thinned to counter irradiation on dark).
 * - "mono": both paths in currentColor — for bright colour blocks
 *   (e.g. navy on the orange hero, where an orange tail would vanish)
 *   and decorative single-colour use.
 */
const PRIMARY_RING =
  "M193.89 134.79 A76.00 76.00 0 1 1 193.89 41.21 A16.00 16.00 0 0 1 168.67 60.91 A44.00 44.00 0 1 0 168.67 115.09 A16.00 16.00 0 0 1 193.89 134.79 Z";
const PRIMARY_TAIL =
  "M165.60 54.00 L197.00 48.10 C212.00 130.00 202.00 222.00 120.80 243.30 L111.20 212.70 C171.00 197.00 181.00 127.00 165.60 54.00 Z";
const REVERSED_RING =
  "M192.71 133.87 A74.50 74.50 0 1 1 192.71 42.13 A14.50 14.50 0 0 1 169.85 59.99 A45.50 45.50 0 1 0 169.85 116.01 A14.50 14.50 0 0 1 192.71 133.87 Z";
const REVERSED_TAIL =
  "M167.00 53.50 L196.00 48.00 C210.00 130.00 200.00 220.00 122.00 241.00 L113.00 214.00 C172.00 198.00 180.00 128.00 167.00 53.50 Z";

export type LoopMarkVariant = "color" | "reversed" | "mono";

export function LoopMark({
  size = 40,
  variant = "mono",
  className = "",
  ringClassName = "",
  stemClassName = "",
}: {
  size?: number;
  variant?: LoopMarkVariant;
  className?: string;
  ringClassName?: string;
  stemClassName?: string;
}) {
  const reversed = variant === "reversed";
  const ringFill =
    variant === "color" ? "#0d2438" : reversed ? "#fff6e9" : "currentColor";
  const tailFill = variant === "mono" ? "currentColor" : "#e85d26";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d={reversed ? REVERSED_RING : PRIMARY_RING}
        fill={ringFill}
        fillRule="evenodd"
        className={ringClassName}
      />
      <path
        d={reversed ? REVERSED_TAIL : PRIMARY_TAIL}
        fill={tailFill}
        fillRule="evenodd"
        className={stemClassName}
      />
    </svg>
  );
}

/**
 * Mark + LOOP9 wordmark.
 * tone "cream" = navy grounds (reversed mark, cream letters, orange 9).
 * tone "navy"  = bright grounds — orange, mustard (mono navy throughout,
 *                so the orange tail never disappears into an orange hero).
 * tone "color" = cream / white / sky grounds (primary navy + orange mark,
 *                navy letters, orange 9).
 */
export function LoopWordmark({
  size = 36,
  tone = "cream",
  className = "",
}: {
  size?: number;
  tone?: "cream" | "navy" | "color";
  className?: string;
}) {
  const onDark = tone === "cream";
  return (
    <span
      className={`inline-flex items-center gap-2.5 ${
        onDark ? "text-loop-cream" : "text-loop-navy"
      } ${className}`}
    >
      <LoopMark
        size={size}
        variant={onDark ? "reversed" : tone === "color" ? "color" : "mono"}
        className={tone === "navy" ? "text-loop-navy" : ""}
      />
      <span
        className="loop-display"
        style={{ fontSize: size * 0.72, lineHeight: 1 }}
      >
        LOOP<span className={tone === "navy" ? "" : "text-loop-orange"}>9</span>
      </span>
    </span>
  );
}
