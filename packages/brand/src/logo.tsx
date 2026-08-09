import { useId, type SVGProps } from "react";

import { brandTokens } from "./tokens";
import { getLogoPhase, type LogoPhase } from "./phase";
import {
  getLogoGradientStops,
  type GradientLogoAppearance,
  type ThemeLogoAppearance
} from "./theme-identity";

export type LogoAppearance = "auto" | LogoPhase | ThemeLogoAppearance | "mono-black" | "mono-white";

export interface LogoProps extends Omit<SVGProps<SVGSVGElement>, "children" | "height" | "width"> {
  /**
   * Static contexts must use a named appearance. `auto` is intended for the
   * authenticated product, where `timeZone` comes from the saved profile.
   */
  appearance?: LogoAppearance;
  /**
   * The date used for automatic phase selection. Pass a server-owned timestamp
   * when the same markup must hydrate deterministically.
   */
  at?: Date;
  /**
   * Saved IANA timezone, for example `Europe/Zagreb`.
   */
  timeZone?: string;
  /**
   * Render the mark alone or the horizontal mark and wordmark lockup.
   */
  variant?: "mark" | "lockup";
  /**
   * Height in CSS pixels. The lockup calculates its width from the master.
   */
  size?: number;
  /**
   * Adds an accessible image name. Without a title the decorative logo is
   * hidden from assistive technology.
   */
  title?: string;
}

const viewBoxes = {
  mark: "0 0 64 64",
  lockup: "0 0 226 64"
} as const;

const aspectRatios = {
  mark: 1,
  lockup: 226 / 64
} as const;

function GradientMark({
  appearance,
  instanceId
}: {
  appearance: GradientLogoAppearance;
  instanceId: string;
}) {
  const stops = getLogoGradientStops(appearance);
  const gradientId = `uredan-${appearance}-${instanceId}-gradient`;
  const shadowId = `uredan-${appearance}-${instanceId}-shadow`;

  return (
    <>
      <defs>
        <linearGradient
          id={gradientId}
          x1="8"
          y1="56"
          x2="56"
          y2="8"
          gradientUnits="userSpaceOnUse"
        >
          {stops.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </linearGradient>
        <filter
          id={shadowId}
          x="0"
          y="0"
          width="64"
          height="64"
          colorInterpolationFilters="sRGB"
          filterUnits="userSpaceOnUse"
        >
          <feDropShadow
            dx="0"
            dy="0.5"
            floodColor="#0c0a09"
            floodOpacity="0.18"
            stdDeviation="0.5"
          />
        </filter>
      </defs>
      <circle cx="32" cy="32" r="30" fill={`url(#${gradientId})`} filter={`url(#${shadowId})`} />
    </>
  );
}

function MonochromeMark({ appearance }: { appearance: "mono-black" | "mono-white" }) {
  return (
    <circle cx="32" cy="32" r="30" fill={appearance === "mono-black" ? "#0c0a09" : "#ffffff"} />
  );
}

export function Logo({
  appearance = "day",
  at,
  className,
  size = 32,
  style,
  timeZone,
  title,
  variant = "mark",
  ...svgProps
}: LogoProps) {
  const instanceId = useId().replaceAll(":", "");

  if (appearance === "auto" && !timeZone) {
    throw new RangeError("timeZone is required when Logo appearance is auto");
  }

  const resolvedAppearance =
    appearance === "auto" ? getLogoPhase(at ?? new Date(), timeZone) : appearance;
  const width = size * aspectRatios[variant];

  return (
    <svg
      {...svgProps}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={className}
      height={size}
      role={title ? "img" : undefined}
      style={{
        ...(resolvedAppearance === "mono-white"
          ? { color: brandTokens.color.light.canvas }
          : resolvedAppearance === "mono-black"
            ? { color: brandTokens.color.light.textStrong }
            : {}),
        display: "block",
        flex: "none",
        ...style
      }}
      viewBox={viewBoxes[variant]}
      width={width}
      xmlns="http://www.w3.org/2000/svg"
    >
      {title ? <title>{title}</title> : null}
      {resolvedAppearance === "mono-black" || resolvedAppearance === "mono-white" ? (
        <MonochromeMark appearance={resolvedAppearance} />
      ) : (
        <GradientMark appearance={resolvedAppearance} instanceId={instanceId} />
      )}
      {variant === "lockup" ? (
        <text
          x="82"
          y="45"
          fill="currentColor"
          fontFamily={brandTokens.type.family}
          fontSize="42"
          fontWeight={brandTokens.type.weightSemibold}
          letterSpacing="-1"
        >
          uredan
        </text>
      ) : null}
    </svg>
  );
}
