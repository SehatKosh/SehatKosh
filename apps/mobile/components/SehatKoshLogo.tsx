import React from "react";
import Svg, { G, Path } from "react-native-svg";
import { useTheme } from "../context/ThemeContext";

interface SehatKoshLogoProps {
  size?: number;
  variant?: "auto" | "light" | "dark";
  monochromeColor?: string;
}

const OUTER_SHIELD_PATHS = [
  "M 500 132 L 228 242 C 204 252 190 274 190 300 L 190 498 L 238 498 L 238 304 C 238 292 245 282 256 277 L 500 179 Z",
  "M 524 132 L 796 242 C 820 252 834 274 834 300 L 834 498 L 786 498 L 786 304 C 786 292 779 282 768 277 L 524 179 Z",
  "M 190 526 L 190 554 C 190 704 318 824 500 894 L 500 842 C 344 778 238 678 238 554 L 238 526 Z",
  "M 834 526 L 834 554 C 834 704 706 824 524 894 L 524 842 C 680 778 786 678 786 554 L 786 526 Z",
];

const INNER_SHIELD_PATHS = [
  "M 500 206 L 278 296 C 266 301 260 311 260 324 L 260 498 L 294 498 L 294 330 C 294 324 298 318 304 315 L 500 236 Z",
  "M 524 206 L 746 296 C 758 301 764 311 764 324 L 764 498 L 730 498 L 730 330 C 730 324 726 318 720 315 L 524 236 Z",
  "M 260 526 L 260 552 C 260 666 360 762 500 818 L 500 782 C 378 730 294 648 294 552 L 294 526 Z",
  "M 764 526 L 764 552 C 764 666 664 762 524 818 L 524 782 C 646 730 730 648 730 552 L 730 526 Z",
];

const CROSS_PATHS = [
  "M 456 336 L 568 336 L 568 456 L 688 456 L 688 500 L 568 500 L 552 454 L 544 438 L 516 576 L 486 384 L 474 384 L 451 512 L 444 500 L 336 500 L 336 456 L 456 456 Z",
  "M 336 524 L 434 524 L 448 552 L 460 552 L 479 448 L 509 634 L 523 634 L 549 504 L 554 524 L 688 524 L 688 568 L 568 568 L 568 688 L 456 688 L 456 568 L 336 568 Z",
];

/**
 * Vectorized SehatKosh Shield + ECG Cross emblem.
 * Automatically adapts outer emerald and inner forest/mint contrast to light/dark themes.
 */
export function SehatKoshLogo({
  size = 48,
  variant = "auto",
  monochromeColor,
}: SehatKoshLogoProps) {
  const { isDark } = useTheme();
  const useDark = variant === "dark" || (variant === "auto" && isDark);

  const outerColor = monochromeColor ?? (useDark ? "#10B981" : "#00B85E");
  const innerColor = monochromeColor ?? (useDark ? "#A7F3D0" : "#053D29");

  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <G fill={outerColor}>
        {OUTER_SHIELD_PATHS.map((d, i) => (
          <Path key={`outer-${i}`} d={d} />
        ))}
      </G>
      <G fill={innerColor}>
        {INNER_SHIELD_PATHS.map((d, i) => (
          <Path key={`inner-${i}`} d={d} />
        ))}
        {CROSS_PATHS.map((d, i) => (
          <Path key={`cross-${i}`} d={d} />
        ))}
      </G>
    </Svg>
  );
}
