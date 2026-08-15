"use client";

import {
  BoldIcon,
  Code2Icon,
  EyeIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  PencilIcon,
  QuoteIcon,
  StrikethroughIcon
} from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { MarkdownContent } from "./markdown-content";
import { Textarea, type TextareaProps } from "./textarea";

type MarkdownEditorCommand =
  "bold" | "italic" | "strike" | "link" | "bullet" | "ordered" | "quote" | "code";

export type MarkdownEditorProps = Omit<TextareaProps, "value" | "onChange"> & {
  ref?: Ref<HTMLTextAreaElement>;
  value: string;
  onValueChange: (value: string) => void;
  label?: string;
};

const commandDetails: Array<{
  command: MarkdownEditorCommand;
  label: string;
  icon: typeof BoldIcon;
}> = [
  { command: "bold", label: "Bold", icon: BoldIcon },
  { command: "italic", label: "Italic", icon: ItalicIcon },
  { command: "strike", label: "Strikethrough", icon: StrikethroughIcon },
  { command: "link", label: "Link", icon: LinkIcon },
  { command: "bullet", label: "Bulleted list", icon: ListIcon },
  { command: "ordered", label: "Numbered list", icon: ListOrderedIcon },
  { command: "quote", label: "Quote", icon: QuoteIcon },
  { command: "code", label: "Code", icon: Code2Icon }
];

function transformMarkdownSelection(
  value: string,
  start: number,
  end: number,
  command: MarkdownEditorCommand
): { value: string; start: number; end: number } {
  const selected = value.slice(start, end);
  const wrap = (before: string, after = before, placeholder = "text") => {
    const content = selected || placeholder;
    return {
      value: `${value.slice(0, start)}${before}${content}${after}${value.slice(end)}`,
      start: start + before.length,
      end: start + before.length + content.length
    };
  };

  if (command === "bold") return wrap("**");
  if (command === "italic") return wrap("_");
  if (command === "strike") return wrap("~~");
  if (command === "code") {
    return selected.includes("\n") ? wrap("```\n", "\n```", "code") : wrap("`", "`", "code");
  }
  if (command === "link") {
    const label = selected || "link text";
    const prefix = `[${label}](`;
    const href = "https://";
    return {
      value: `${value.slice(0, start)}${prefix}${href})${value.slice(end)}`,
      start: start + prefix.length,
      end: start + prefix.length + href.length
    };
  }

  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lineEndIndex = value.indexOf("\n", end);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  const lines = value.slice(lineStart, lineEnd).split("\n");
  const marker = command === "bullet" ? "- " : command === "quote" ? "> " : null;
  const transformed = lines.map((line, index) => `${marker ?? `${index + 1}. `}${line}`).join("\n");
  return {
    value: `${value.slice(0, lineStart)}${transformed}${value.slice(lineEnd)}`,
    start: lineStart,
    end: lineStart + transformed.length
  };
}

export function MarkdownEditor({
  ref,
  value,
  onValueChange,
  label = "Notes",
  disabled = false,
  className,
  onKeyDown,
  ...textareaProps
}: MarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<"write" | "preview">(() => (disabled ? "preview" : "write"));
  useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

  useEffect(() => {
    if (disabled) setMode("preview");
  }, [disabled]);

  function keepTextareaFocus(event: MouseEvent<HTMLButtonElement>) {
    if (mode === "write") event.preventDefault();
  }

  function applyCommand(command: MarkdownEditorCommand) {
    const textarea = textareaRef.current;
    if (!textarea || disabled || mode !== "write") return;
    const next = transformMarkdownSelection(
      value,
      textarea.selectionStart ?? value.length,
      textarea.selectionEnd ?? value.length,
      command
    );
    onValueChange(next.value);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(next.start, next.end);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLocaleLowerCase("en");
      const command = key === "b" ? "bold" : key === "i" ? "italic" : key === "k" ? "link" : null;
      if (command) {
        event.preventDefault();
        applyCommand(command);
        return;
      }
    }
    onKeyDown?.(event);
  }

  return (
    <div
      data-slot="markdown-editor"
      data-mode={mode}
      className="rounded-lg border border-input bg-background"
    >
      <div className="flex flex-wrap items-center gap-0.5 border-b border-border p-1">
        <div
          role="toolbar"
          aria-label={`${label} Markdown formatting`}
          className="flex flex-wrap gap-0.5"
        >
          {commandDetails.map(({ command, label: commandLabel, icon: Icon }) => (
            <Button
              key={command}
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled || mode !== "write"}
              aria-label={commandLabel}
              onMouseDown={keepTextareaFocus}
              onClick={() => applyCommand(command)}
            >
              <Icon aria-hidden="true" />
            </Button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-0.5" aria-label={`${label} editor mode`}>
          <Button
            type="button"
            variant={mode === "write" ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={mode === "write"}
            disabled={disabled}
            onClick={() => {
              setMode("write");
              requestAnimationFrame(() => textareaRef.current?.focus());
            }}
          >
            <PencilIcon aria-hidden="true" />
            Write
          </Button>
          <Button
            type="button"
            variant={mode === "preview" ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
          >
            <EyeIcon aria-hidden="true" />
            Preview
          </Button>
        </div>
      </div>

      {mode === "write" && !disabled ? (
        <Textarea
          {...textareaProps}
          ref={textareaRef}
          value={value}
          disabled={disabled}
          onChange={(event) => onValueChange(event.currentTarget.value)}
          onKeyDown={handleKeyDown}
          className={cn(
            "min-h-36 resize-y rounded-none border-0 shadow-none focus-visible:border-transparent focus-visible:ring-0",
            className
          )}
        />
      ) : (
        <div
          data-slot="markdown-editor-preview"
          className={cn(
            "min-h-36 p-3",
            !value && "grid place-items-center text-sm text-muted-foreground"
          )}
        >
          {value ? <MarkdownContent>{value}</MarkdownContent> : "Nothing to preview yet."}
        </div>
      )}
    </div>
  );
}

export { transformMarkdownSelection };
