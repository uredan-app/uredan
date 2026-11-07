"use client";

import { Trash2Icon, UploadIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";

export type CustomIconFieldProps = {
  /** Names the thing being decorated, e.g. `List` or `label`. Used in every control's label. */
  subject: string;
  /** The icon as it renders today, at a size large enough to judge the uploaded image. */
  preview: ReactNode;
  hasCustomIcon: boolean;
  saving?: boolean;
  disabled?: boolean;
  /** Explains why the controls are unavailable, such as an offline session. */
  note?: string | null;
  onSelect: (file: File) => void;
  onRemove: () => void;
  className?: string;
};

/**
 * Uploads one private raster image that replaces a curated preset glyph. The preset stays the
 * fallback, so removing the image is always available while one is stored and never fires a
 * pointless write when the subject already uses its standard icon.
 */
export function CustomIconField({
  subject,
  preview,
  hasCustomIcon,
  saving = false,
  disabled = false,
  note = null,
  onSelect,
  onRemove,
  className
}: CustomIconFieldProps) {
  const unavailable = disabled || saving;
  return (
    <div className={cn("grid gap-2 rounded-lg border border-border/70 p-3", className)}>
      <div className="flex items-center gap-3">
        {preview}
        <div className="min-w-0">
          <p className="text-xs font-medium">Custom icon</p>
          <p className="text-xs text-muted-foreground">
            Static PNG, JPEG, or WebP; up to 512×512 px and 128 KB.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* The input carries the focus, so the styled label mirrors the shared focus treatment. */}
        <label
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background",
            unavailable && "pointer-events-none opacity-50"
          )}
        >
          <UploadIcon />
          {saving ? "Saving…" : "Upload icon"}
          <input
            type="file"
            className="sr-only"
            aria-label={`${saving ? "Saving…" : "Upload icon"}: custom ${subject} icon`}
            accept="image/png,image/jpeg,image/webp"
            disabled={unavailable}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0] ?? null;
              event.currentTarget.value = "";
              if (file) onSelect(file);
            }}
          />
        </label>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Use standard icon: remove the custom ${subject} icon`}
          disabled={unavailable || !hasCustomIcon}
          onClick={onRemove}
        >
          <Trash2Icon />
          Use standard icon
        </Button>
      </div>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}
