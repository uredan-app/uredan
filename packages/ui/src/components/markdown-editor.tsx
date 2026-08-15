"use client";

import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs
} from "@blocknote/core";
import { getDefaultSlashMenuItems } from "@blocknote/core/extensions";
import { en } from "@blocknote/core/locales";
import {
  BasicTextStyleButton,
  BlockNoteViewEditor,
  BlockTypeSelect,
  blockTypeSelectItems,
  CreateLinkButton,
  FormattingToolbar,
  NestBlockButton,
  UnnestBlockButton,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useEditorState
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import {
  ChevronDownIcon,
  ImageIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  PlusIcon,
  QuoteIcon,
  SeparatorHorizontalIcon,
  SquareCodeIcon,
  Table2Icon
} from "lucide-react";
import {
  Component,
  type ClipboardEventHandler,
  type DragEventHandler,
  type FocusEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState
} from "react";

import { cn } from "../lib/utils";
import { MarkdownContent } from "./markdown-content";
import { Textarea } from "./textarea";

const markdownSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ allowToggleHeadings: false }),
    quote: defaultBlockSpecs.quote,
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    codeBlock: defaultBlockSpecs.codeBlock,
    divider: defaultBlockSpecs.divider,
    table: defaultBlockSpecs.table,
    image: defaultBlockSpecs.image
  },
  inlineContentSpecs: defaultInlineContentSpecs,
  styleSpecs: {
    bold: defaultStyleSpecs.bold,
    italic: defaultStyleSpecs.italic,
    strike: defaultStyleSpecs.strike,
    code: defaultStyleSpecs.code
  }
});

const markdownBlockTypeItems = [
  ...blockTypeSelectItems(en),
  {
    name: en.slash_menu.code_block.title,
    type: "codeBlock",
    icon: SquareCodeIcon
  }
];

type MarkdownTransformBlockType =
  "bulletListItem" | "numberedListItem" | "checkListItem" | "quote" | "codeBlock";

type InsertBlockKey = "table" | "divider" | "image";

const insertBlockIcons: Record<InsertBlockKey, ReactNode> = {
  table: <Table2Icon aria-hidden="true" />,
  divider: <SeparatorHorizontalIcon aria-hidden="true" />,
  image: <ImageIcon aria-hidden="true" />
};

export type MarkdownEditorProps = {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  onBlur?: (value: string) => void;
  onPaste?: ClipboardEventHandler<HTMLElement>;
  onDragOver?: DragEventHandler<HTMLElement>;
  onDrop?: DragEventHandler<HTMLElement>;
  label?: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  className?: string;
};

function normalizeMarkdownValue(value: string): string {
  return value.trimEnd();
}

function labelChecklistControls(container: HTMLElement) {
  for (const checkbox of container.querySelectorAll<HTMLInputElement>(
    '.bn-block-content[data-content-type="checkListItem"] input[type="checkbox"]'
  )) {
    const item = checkbox.closest<HTMLElement>(
      '.bn-block-content[data-content-type="checkListItem"]'
    );
    const text = item?.querySelector<HTMLElement>(".bn-inline-content")?.textContent?.trim();
    checkbox.setAttribute(
      "aria-label",
      `${checkbox.checked ? "Mark incomplete" : "Mark complete"}: ${text || "Checklist item"}`
    );
  }
}

function labelFormattingControls(container: HTMLElement) {
  for (const blockTypeSelect of container.querySelectorAll<HTMLElement>(
    '[data-slot="markdown-editor-toolbar"] [role="combobox"]'
  )) {
    blockTypeSelect.setAttribute("aria-label", "Block type");
  }
}

function labelEditorControls(container: HTMLElement) {
  labelChecklistControls(container);
  labelFormattingControls(container);
}

function SourceFallback({
  id,
  value,
  onValueChange,
  onBlur,
  onPaste,
  onDragOver,
  onDrop,
  label = "Notes",
  placeholder,
  maxLength,
  className
}: MarkdownEditorProps) {
  return (
    <Textarea
      id={id}
      value={value}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-label={id ? undefined : label}
      onChange={(event) => onValueChange(event.currentTarget.value)}
      onBlur={(event) => onBlur?.(event.currentTarget.value)}
      onPaste={onPaste}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn("min-h-36 resize-y", className)}
    />
  );
}

function MarkdownBlockStyleButton({
  type,
  label,
  icon
}: {
  type: MarkdownTransformBlockType;
  label: string;
  icon: ReactNode;
}) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor(markdownSchema);
  const selectedBlocks = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor.getSelection()?.blocks || [editor.getTextCursorPosition().block]
  });
  const canTransform = selectedBlocks.every((block) => Array.isArray(block.content));
  const isSelected = canTransform && selectedBlocks.every((block) => block.type === type);

  function toggleBlockStyle() {
    if (!canTransform) return;
    const nextType = isSelected ? "paragraph" : type;
    editor.focus();
    editor.transact(() => {
      for (const block of selectedBlocks) {
        editor.updateBlock(block, { type: nextType } as never);
      }
    });
  }

  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      isSelected={isSelected}
      isDisabled={!canTransform}
      label={label}
      mainTooltip={label}
      onClick={toggleBlockStyle}
      icon={icon}
    />
  );
}

function MarkdownInsertBlockMenu() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor(markdownSchema);
  const items = getDefaultSlashMenuItems(editor).filter((item) =>
    (["table", "divider", "image"] as string[]).includes(item.key)
  );

  return (
    <Components.Generic.Menu.Root position="bottom-start">
      <Components.Generic.Menu.Trigger>
        <Components.Generic.Menu.Button
          className="bn-button uredan-markdown-editor-insert"
          label="Insert block"
          icon={<PlusIcon aria-hidden="true" />}
        >
          <span>Insert</span>
          <ChevronDownIcon aria-hidden="true" />
        </Components.Generic.Menu.Button>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown className="bn-menu-dropdown">
        {items.map((item) => (
          <Components.Generic.Menu.Item
            key={item.key}
            icon={insertBlockIcons[item.key as InsertBlockKey]}
            onClick={item.onItemClick}
          >
            {item.title}
          </Components.Generic.Menu.Item>
        ))}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

function MarkdownFormattingToolbar() {
  return (
    <FormattingToolbar>
      <div role="group" aria-label="Block type" className="uredan-markdown-toolbar-group">
        <BlockTypeSelect items={markdownBlockTypeItems} />
      </div>
      <div role="group" aria-label="Text styles" className="uredan-markdown-toolbar-group">
        <BasicTextStyleButton basicTextStyle="bold" />
        <BasicTextStyleButton basicTextStyle="italic" />
        <BasicTextStyleButton basicTextStyle="strike" />
        <BasicTextStyleButton basicTextStyle="code" />
        <CreateLinkButton />
      </div>
      <div role="group" aria-label="Block styles" className="uredan-markdown-toolbar-group">
        <MarkdownBlockStyleButton
          type="bulletListItem"
          label="Bulleted list"
          icon={<ListIcon aria-hidden="true" />}
        />
        <MarkdownBlockStyleButton
          type="numberedListItem"
          label="Numbered list"
          icon={<ListOrderedIcon aria-hidden="true" />}
        />
        <MarkdownBlockStyleButton
          type="checkListItem"
          label="Checklist"
          icon={<ListChecksIcon aria-hidden="true" />}
        />
        <MarkdownBlockStyleButton
          type="quote"
          label="Quote"
          icon={<QuoteIcon aria-hidden="true" />}
        />
        <MarkdownBlockStyleButton
          type="codeBlock"
          label="Code block"
          icon={<SquareCodeIcon aria-hidden="true" />}
        />
      </div>
      <div role="group" aria-label="Block actions" className="uredan-markdown-toolbar-group">
        <UnnestBlockButton />
        <NestBlockButton />
        <MarkdownInsertBlockMenu />
      </div>
    </FormattingToolbar>
  );
}

function RichMarkdownEditor(props: MarkdownEditorProps) {
  const {
    id,
    value,
    onValueChange,
    onBlur,
    onPaste,
    onDragOver,
    onDrop,
    label = "Notes",
    placeholder = "Add notes",
    maxLength,
    className
  } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const acceptedValueRef = useRef(value);
  const suppressChangeRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [limitExceeded, setLimitExceeded] = useState(false);
  const editor = useCreateBlockNote(
    {
      schema: markdownSchema,
      animations: false,
      dictionary: {
        ...en,
        placeholders: { ...en.placeholders, default: placeholder }
      },
      domAttributes: {
        editor: {
          ...(id ? { id } : {}),
          "aria-label": label,
          "aria-multiline": "true"
        }
      },
      links: {
        HTMLAttributes: {
          target: "_blank",
          rel: "noopener noreferrer"
        }
      },
      tables: { headers: true }
    },
    [id, label, placeholder]
  );

  useEffect(() => {
    const initialValue = acceptedValueRef.current;
    const blocks = editor.tryParseMarkdownToBlocks(initialValue);
    suppressChangeRef.current = true;
    editor.replaceBlocks(editor.document, blocks);
    setReady(true);
    const frame = requestAnimationFrame(() => {
      suppressChangeRef.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  useEffect(() => {
    if (!ready || value === acceptedValueRef.current) return;
    const blocks = editor.tryParseMarkdownToBlocks(value);
    suppressChangeRef.current = true;
    editor.replaceBlocks(editor.document, blocks);
    acceptedValueRef.current = value;
    setLimitExceeded(false);
    const frame = requestAnimationFrame(() => {
      suppressChangeRef.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, ready, value]);

  useEffect(() => {
    const container = containerRef.current;
    if (!ready || !container) return;
    labelEditorControls(container);
    const observer = new MutationObserver(() => labelEditorControls(container));
    observer.observe(container, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [ready]);

  function restoreAcceptedValue() {
    suppressChangeRef.current = true;
    editor.replaceBlocks(
      editor.document,
      editor.tryParseMarkdownToBlocks(acceptedValueRef.current)
    );
    requestAnimationFrame(() => {
      suppressChangeRef.current = false;
      editor.focus();
    });
  }

  function handleChange() {
    if (suppressChangeRef.current) return;
    if (containerRef.current) labelEditorControls(containerRef.current);
    const markdown = normalizeMarkdownValue(editor.blocksToMarkdownLossy(editor.document));
    if (maxLength !== undefined && markdown.length > maxLength) {
      setLimitExceeded(true);
      restoreAcceptedValue();
      return;
    }
    setLimitExceeded(false);
    acceptedValueRef.current = markdown;
    onValueChange(markdown);
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const nextTarget = event.relatedTarget;
    if (
      nextTarget instanceof Element &&
      (containerRef.current?.contains(nextTarget) || editor.isWithinEditor(nextTarget))
    ) {
      return;
    }
    const markdown = normalizeMarkdownValue(editor.blocksToMarkdownLossy(editor.document));
    if (maxLength !== undefined && markdown.length > maxLength) {
      setLimitExceeded(true);
      restoreAcceptedValue();
      onBlur?.(acceptedValueRef.current);
      return;
    }
    setLimitExceeded(false);
    if (markdown !== acceptedValueRef.current) {
      acceptedValueRef.current = markdown;
      onValueChange(markdown);
    }
    onBlur?.(markdown);
  }

  if (!ready) return <SourceFallback {...props} />;

  return (
    <div>
      <div
        ref={containerRef}
        data-slot="markdown-editor"
        onBlur={handleBlur}
        onPaste={onPaste}
        onDragOver={onDragOver}
        onDrop={onDrop}
        className={cn(
          "overflow-hidden rounded-lg border border-input bg-background focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50",
          className
        )}
      >
        <BlockNoteView
          editor={editor}
          editable
          onChange={handleChange}
          renderEditor={false}
          formattingToolbar={false}
          sideMenu={false}
          className="uredan-markdown-editor min-h-36 bg-transparent text-foreground"
        >
          <div
            data-slot="markdown-editor-toolbar"
            role="toolbar"
            aria-label={`${label} formatting`}
            className="uredan-markdown-editor-toolbar border-b border-border bg-muted/30"
          >
            <MarkdownFormattingToolbar />
          </div>
          <BlockNoteViewEditor />
        </BlockNoteView>
      </div>
      {limitExceeded ? (
        <p role="alert" className="mt-1 text-xs text-error-foreground">
          Notes can contain up to {maxLength?.toLocaleString("en")} characters.
        </p>
      ) : null}
    </div>
  );
}

type EditorErrorBoundaryProps = {
  fallback: ReactNode;
  resetKey: string;
  children: ReactNode;
};

class EditorErrorBoundary extends Component<EditorErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previousProps: EditorErrorBoundaryProps) {
    if (this.state.failed && previousProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function MarkdownEditor(props: MarkdownEditorProps) {
  const { value, disabled = false, className } = props;
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (disabled) {
    return (
      <div
        data-slot="markdown-editor-readonly"
        className={cn(
          "min-h-36 rounded-lg border border-input bg-background p-3",
          !value && "grid place-items-center text-sm text-muted-foreground",
          className
        )}
      >
        {value ? <MarkdownContent>{value}</MarkdownContent> : "No notes."}
      </div>
    );
  }

  const fallback = <SourceFallback {...props} />;
  if (!mounted) return fallback;

  return (
    <EditorErrorBoundary fallback={fallback} resetKey={`${props.id ?? "notes"}:${value}`}>
      <RichMarkdownEditor {...props} />
    </EditorErrorBoundary>
  );
}

export { labelChecklistControls, markdownSchema, normalizeMarkdownValue };
