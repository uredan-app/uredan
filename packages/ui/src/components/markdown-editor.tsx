"use client";

import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
  formatKeyboardShortcut,
  isTableCellSelection
} from "@blocknote/core";
import {
  FormattingToolbarExtension,
  getDefaultSlashMenuItems,
  ShowSelectionExtension
} from "@blocknote/core/extensions";
import { en } from "@blocknote/core/locales";
import {
  BlockNoteViewEditor,
  BlockTypeSelect,
  blockTypeSelectItems,
  EditLinkMenuItems,
  FormattingToolbar,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useDictionary,
  useEditorDOMElement,
  useEditorState,
  useExtension
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import {
  BoldIcon,
  ChevronDownIcon,
  CodeIcon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  PlusIcon,
  QuoteIcon,
  SeparatorHorizontalIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  Table2Icon
} from "lucide-react";
import {
  Component,
  type ClipboardEventHandler,
  type DragEventHandler,
  type FocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useId,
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

type MarkdownTextStyle = "bold" | "italic" | "strike" | "code";

type InsertBlockKey = "table" | "divider" | "image";

const markdownTextStyleIcons: Record<MarkdownTextStyle, ReactNode> = {
  bold: <BoldIcon aria-hidden="true" />,
  italic: <ItalicIcon aria-hidden="true" />,
  strike: <StrikethroughIcon aria-hidden="true" />,
  code: <CodeIcon aria-hidden="true" />
};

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
      className={cn("min-h-28 max-h-72 resize-y", className)}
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

function MarkdownTextStyleButton({ style }: { style: MarkdownTextStyle }) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor(markdownSchema);
  const dictionary = useDictionary();
  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      const selectedBlocks = editor.getSelection()?.blocks || [
        editor.getTextCursorPosition().block
      ];
      if (!editor.isEditable || !selectedBlocks.some((block) => block.content !== undefined)) {
        return undefined;
      }
      return { active: style in editor.getActiveStyles() };
    }
  });

  if (state === undefined) return null;

  const tooltip = dictionary.formatting_toolbar[style];
  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      isSelected={state.active}
      label={tooltip.tooltip}
      mainTooltip={tooltip.tooltip}
      secondaryTooltip={formatKeyboardShortcut(
        tooltip.secondary_tooltip,
        dictionary.generic.ctrl_shortcut
      )}
      onClick={() => {
        editor.focus();
        editor.toggleStyles({ [style]: true } as never);
      }}
      icon={markdownTextStyleIcons[style]}
    />
  );
}

function MarkdownCreateLinkButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor(markdownSchema);
  const editorDOMElement = useEditorDOMElement();
  const dictionary = useDictionary();
  const formattingToolbar = useExtension(FormattingToolbarExtension);
  const { showSelection } = useExtension(ShowSelectionExtension);
  const [showPopover, setShowPopover] = useState(false);
  const popoverTitleId = useId();
  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      const selectedBlocks = editor.getSelection()?.blocks || [
        editor.getTextCursorPosition().block
      ];
      if (
        !editor.isEditable ||
        isTableCellSelection(editor.prosemirrorState.selection) ||
        !selectedBlocks.some((block) => block.content !== undefined)
      ) {
        return undefined;
      }
      return {
        url: editor.getSelectedLinkUrl(),
        text: editor.getSelectedText(),
        range: {
          from: editor.prosemirrorState.selection.from,
          to: editor.prosemirrorState.selection.to
        }
      };
    }
  });

  useEffect(() => {
    showSelection(showPopover, "createLinkButton");
    return () => showSelection(false, "createLinkButton");
  }, [showPopover, showSelection]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: A changed editor selection closes the contextual link form.
  useEffect(() => setShowPopover(false), [state]);

  useEffect(() => {
    if (!showPopover) return;
    const frame = requestAnimationFrame(() => {
      const title = editorDOMElement?.ownerDocument.getElementById(popoverTitleId);
      title?.closest('[role="dialog"]')?.setAttribute("aria-labelledby", popoverTitleId);
    });
    return () => cancelAnimationFrame(frame);
  }, [editorDOMElement, popoverTitleId, showPopover]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "k") {
        setShowPopover(true);
        event.preventDefault();
      }
    };
    editorDOMElement?.addEventListener("keydown", handleShortcut);
    return () => editorDOMElement?.removeEventListener("keydown", handleShortcut);
  }, [editorDOMElement]);

  if (state === undefined) return null;

  const tooltip = dictionary.formatting_toolbar.link;
  return (
    <Components.Generic.Popover.Root open={showPopover} onOpenChange={setShowPopover}>
      <Components.Generic.Popover.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          label={tooltip.tooltip}
          mainTooltip={tooltip.tooltip}
          secondaryTooltip={formatKeyboardShortcut(
            tooltip.secondary_tooltip,
            dictionary.generic.ctrl_shortcut
          )}
          icon={<LinkIcon aria-hidden="true" />}
          onClick={() => setShowPopover((open) => !open)}
        />
      </Components.Generic.Popover.Trigger>
      <Components.Generic.Popover.Content
        className="bn-popover-content bn-form-popover"
        variant="form-popover"
      >
        <h2 id={popoverTitleId} className="sr-only">
          Create link
        </h2>
        <EditLinkMenuItems
          url={state.url || ""}
          text={state.text}
          range={state.range}
          showTextField={false}
          setToolbarOpen={(open) => formattingToolbar.store.setState(open)}
        />
      </Components.Generic.Popover.Content>
    </Components.Generic.Popover.Root>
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
        <MarkdownTextStyleButton style="bold" />
        <MarkdownTextStyleButton style="italic" />
        <MarkdownTextStyleButton style="strike" />
        <MarkdownTextStyleButton style="code" />
        <MarkdownCreateLinkButton />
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
      <div role="group" aria-label="Insert blocks" className="uredan-markdown-toolbar-group">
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
    placeholder = "",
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

  function focusEditorFromBlankBody(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (
      target.closest(
        '[contenteditable="true"], a, button, input, textarea, select, [role="button"], [role="checkbox"]'
      )
    ) {
      return;
    }
    event.preventDefault();
    editor.focus();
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
          className="uredan-markdown-editor bg-transparent text-foreground"
        >
          <div
            data-slot="markdown-editor-toolbar"
            role="toolbar"
            aria-label={`${label} formatting`}
            className="uredan-markdown-editor-toolbar"
          >
            <MarkdownFormattingToolbar />
          </div>
          <div
            data-slot="markdown-editor-body"
            className="uredan-markdown-editor-body"
            onPointerDown={focusEditorFromBlankBody}
          >
            <BlockNoteViewEditor />
          </div>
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
