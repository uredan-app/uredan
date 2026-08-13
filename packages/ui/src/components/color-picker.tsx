"use client";

import { CheckIcon, PipetteIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent
} from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { Input } from "./input";

export type ColorPickerSwatch = {
  value: string;
  label: string;
};

export type ColorPickerProps = {
  value: string;
  onValueChange: (value: string) => void;
  swatches: readonly ColorPickerSwatch[];
  label?: string;
  allowCustom?: boolean;
  disabled?: boolean;
  className?: string;
};

type RgbColor = { red: number; green: number; blue: number };
type HsvColor = { hue: number; saturation: number; value: number };

const hexColorPattern = /^#[0-9A-F]{6}$/;

export function normalizeHexColor(value: string): string | null {
  const normalized = value.trim().toUpperCase();
  return hexColorPattern.test(normalized) ? normalized : null;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function componentHex(value: number): string {
  return Math.round(clamp(value, 0, 255))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

function rgbToHex({ red, green, blue }: RgbColor): string {
  return `#${componentHex(red)}${componentHex(green)}${componentHex(blue)}`;
}

function hexToRgb(value: string): RgbColor {
  const normalized = normalizeHexColor(value) ?? "#78716C";
  return {
    red: Number.parseInt(normalized.slice(1, 3), 16),
    green: Number.parseInt(normalized.slice(3, 5), 16),
    blue: Number.parseInt(normalized.slice(5, 7), 16)
  };
}

function rgbToHsv({ red, green, blue }: RgbColor): HsvColor {
  const normalized = [red, green, blue].map((component) => component / 255);
  const [r, g, b] = normalized as [number, number, number];
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const delta = maximum - minimum;
  let hue = 0;
  if (delta !== 0) {
    if (maximum === r) hue = 60 * (((g - b) / delta) % 6);
    else if (maximum === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return {
    hue,
    saturation: maximum === 0 ? 0 : (delta / maximum) * 100,
    value: maximum * 100
  };
}

function hsvToRgb({ hue, saturation, value }: HsvColor): RgbColor {
  const boundedHue = ((hue % 360) + 360) % 360;
  const s = clamp(saturation, 0, 100) / 100;
  const v = clamp(value, 0, 100) / 100;
  const chroma = v * s;
  const segment = boundedHue / 60;
  const intermediate = chroma * (1 - Math.abs((segment % 2) - 1));
  const offset = v - chroma;
  const [red, green, blue] =
    segment < 1
      ? [chroma, intermediate, 0]
      : segment < 2
        ? [intermediate, chroma, 0]
        : segment < 3
          ? [0, chroma, intermediate]
          : segment < 4
            ? [0, intermediate, chroma]
            : segment < 5
              ? [intermediate, 0, chroma]
              : [chroma, 0, intermediate];
  return {
    red: Math.round((red + offset) * 255),
    green: Math.round((green + offset) * 255),
    blue: Math.round((blue + offset) * 255)
  };
}

function swatchColor(value: string): string {
  return normalizeHexColor(value) ?? "#78716C";
}

function ColorPicker({
  value,
  onValueChange,
  swatches,
  label = "Color",
  allowCustom = false,
  disabled = false,
  className
}: ColorPickerProps) {
  const customControlsId = useId();
  const normalizedValue = normalizeHexColor(value) ?? "#78716C";
  const normalizedSwatches = useMemo(
    () =>
      swatches
        .map((swatch) => ({ ...swatch, value: normalizeHexColor(swatch.value) }))
        .filter((swatch): swatch is ColorPickerSwatch & { value: string } => Boolean(swatch.value)),
    [swatches]
  );
  const selectedPreset = normalizedSwatches.find((swatch) => swatch.value === normalizedValue);
  const [customOpen, setCustomOpen] = useState(allowCustom && !selectedPreset);
  const [hexDraft, setHexDraft] = useState(normalizedValue);
  const hsv = rgbToHsv(hexToRgb(normalizedValue));
  const rgb = hexToRgb(normalizedValue);

  useEffect(() => setHexDraft(normalizedValue), [normalizedValue]);

  function commitHsv(next: HsvColor) {
    onValueChange(rgbToHex(hsvToRgb(next)));
  }

  function updateSaturationValue(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    commitHsv({
      hue: hsv.hue,
      saturation: clamp(((event.clientX - bounds.left) / bounds.width) * 100, 0, 100),
      value: clamp(100 - ((event.clientY - bounds.top) / bounds.height) * 100, 0, 100)
    });
  }

  function handleSaturationValueKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 10 : 1;
    let next = hsv;
    if (event.key === "ArrowLeft") next = { ...hsv, saturation: hsv.saturation - step };
    else if (event.key === "ArrowRight") next = { ...hsv, saturation: hsv.saturation + step };
    else if (event.key === "ArrowUp") next = { ...hsv, value: hsv.value + step };
    else if (event.key === "ArrowDown") next = { ...hsv, value: hsv.value - step };
    else if (event.key === "Home") next = { ...hsv, saturation: 0 };
    else if (event.key === "End") next = { ...hsv, saturation: 100 };
    else return;
    event.preventDefault();
    commitHsv(next);
  }

  function commitRgb(component: keyof RgbColor, rawValue: string) {
    if (rawValue.trim() === "") return;
    const parsed = Number.parseInt(rawValue, 10);
    if (!Number.isFinite(parsed)) return;
    onValueChange(rgbToHex({ ...rgb, [component]: clamp(parsed, 0, 255) }));
  }

  function commitHexDraft() {
    const next = normalizeHexColor(hexDraft.startsWith("#") ? hexDraft : `#${hexDraft}`);
    if (next) onValueChange(next);
    else setHexDraft(normalizedValue);
  }

  const spectrumStyle = {
    "--color-picker-hue": `hsl(${hsv.hue} 100% 50%)`
  } as CSSProperties;

  return (
    <fieldset className={cn("min-w-0", className)} disabled={disabled}>
      <legend className="text-xs font-medium text-muted-foreground">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-2" aria-label={`${label} presets`}>
        {normalizedSwatches.map((swatch) => {
          const selected = swatch.value === normalizedValue;
          return (
            <button
              key={`${swatch.label}:${swatch.value}`}
              type="button"
              className="grid size-8 min-h-11 min-w-11 place-items-center rounded-full border border-black/10 outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 sm:min-w-0"
              style={{ backgroundColor: swatchColor(swatch.value) }}
              aria-label={`${swatch.label}, ${swatch.value}`}
              aria-pressed={selected}
              title={swatch.label}
              onClick={() => onValueChange(swatch.value)}
            >
              {selected ? (
                <span className="grid size-4 place-items-center rounded-full bg-background/90 text-foreground shadow-sm">
                  <CheckIcon className="size-3" aria-hidden="true" />
                </span>
              ) : null}
            </button>
          );
        })}
        {allowCustom ? (
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-expanded={customOpen}
            aria-controls={customControlsId}
            aria-label={`Custom color, ${normalizedValue}`}
            onClick={() => setCustomOpen((current) => !current)}
          >
            <PipetteIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {allowCustom && customOpen ? (
        <div id={customControlsId} className="mt-3 grid gap-3 rounded-lg border bg-muted/30 p-3">
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label="Color saturation and brightness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.saturation)}
            aria-valuetext={`${Math.round(hsv.saturation)}% saturation, ${Math.round(hsv.value)}% brightness`}
            aria-disabled={disabled || undefined}
            className="relative h-32 touch-none overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            style={{
              ...spectrumStyle,
              background:
                "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--color-picker-hue))"
            }}
            onPointerDown={(event) => {
              if (disabled) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              updateSaturationValue(event);
            }}
            onPointerMove={(event) => {
              if (!disabled && event.currentTarget.hasPointerCapture(event.pointerId)) {
                updateSaturationValue(event);
              }
            }}
            onKeyDown={handleSaturationValueKeyDown}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
              style={{ left: `${hsv.saturation}%`, top: `${100 - hsv.value}%` }}
            />
          </div>

          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Hue
            <input
              type="range"
              min={0}
              max={359}
              value={Math.round(hsv.hue)}
              disabled={disabled}
              aria-label="Color hue"
              className="h-3 w-full cursor-pointer appearance-none rounded-full border border-black/10 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
              style={{
                background:
                  "linear-gradient(to right, #ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)"
              }}
              onChange={(event) => commitHsv({ ...hsv, hue: Number(event.target.value) })}
            />
          </label>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem]">
            <label className="col-span-3 grid min-w-0 gap-1 text-[0.6875rem] text-muted-foreground sm:col-span-1">
              Hex
              <Input
                value={hexDraft}
                disabled={disabled}
                aria-label="Hex color"
                className="h-8 px-2 font-mono text-xs uppercase"
                maxLength={7}
                onChange={(event) => setHexDraft(event.target.value.toUpperCase())}
                onBlur={commitHexDraft}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitHexDraft();
                  } else if (event.key === "Escape") {
                    setHexDraft(normalizedValue);
                  }
                }}
              />
            </label>
            {(
              [
                ["red", "R"],
                ["green", "G"],
                ["blue", "B"]
              ] as const
            ).map(([component, shortLabel]) => (
              <label
                key={component}
                className="grid min-w-0 gap-1 text-[0.6875rem] text-muted-foreground"
              >
                {shortLabel}
                <Input
                  type="number"
                  min={0}
                  max={255}
                  value={rgb[component]}
                  disabled={disabled}
                  aria-label={`${component[0]!.toUpperCase()}${component.slice(1)} color value`}
                  className="h-8 px-2 text-xs tabular-nums"
                  onChange={(event) => commitRgb(component, event.target.value)}
                />
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            Selected {selectedPreset?.label ?? "custom color"}, {normalizedValue}
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}

export { ColorPicker };
