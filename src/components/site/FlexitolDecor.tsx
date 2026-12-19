import type { CSSProperties } from "react";
import { Droplets, Leaf, Sun } from "lucide-react";

// [left, top, size] as percentages of the frame the bubbles float in.
const BUBBLES: ReadonlyArray<readonly [number, number, number]> = [
  [12, 12, 19],
  [31, 6, 6],
  [83, 45, 12],
  [71, 72, 19],
  [86, 22, 5],
  [23, 64, 7],
  [63, 8, 10],
  [6, 55, 9],
];

/** Decorative water bubbles. Purely visual, so hidden from assistive tech. */
export function Bubbles() {
  return (
    <>
      {BUBBLES.map(([left, top, size]) => (
        <i
          key={`${left}-${top}-${size}`}
          className="fx-bubble"
          aria-hidden
          style={
            {
              "--l": `${left}%`,
              "--t": `${top}%`,
              "--r": `${size}%`,
            } as CSSProperties
          }
        />
      ))}
    </>
  );
}

const ICONS = [Droplets, Leaf, Sun];

/** Stand-in artwork for a benefit that has no uploaded image. */
export function BenefitGraphic({ index }: { index: number }) {
  const Icon = ICONS[index % ICONS.length];
  return (
    <span className="fx-graphic" aria-hidden>
      <Bubbles />
      <Icon />
    </span>
  );
}
