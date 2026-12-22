"use client";

import {
  Button,
  CustomIconField,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  InlineError,
  LabelColorIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TASK_LABEL_COLOR_NAMES,
  TASK_LABEL_COLOR_TOKENS,
  TASK_LABEL_ICON_OPTIONS,
  buttonVariants,
  type TaskLabelColorToken,
  type TaskLabelIconName
} from "@uredan/ui";
import {
  ArchiveIcon,
  EllipsisIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";

export type ListLabelManagerLabel = {
  id: string;
  name: string;
  colorToken: TaskLabelColorToken;
  icon?: TaskLabelIconName | null;
  customIconUrl?: string | null;
  archived: boolean;
  version: number;
};

type ListLabelManagerProps = {
  listName: string;
  labels: readonly ListLabelManagerLabel[];
  loading?: boolean;
  pending?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /**
   * Offline while the other changes save on this device (ADR 0055, Track B): custom icons and
   * permanent deletion still need a connection. Delete permanently stays focusable and says why,
   * as in the Tasks sidebar's Labels section.
   */
  serverChangesOffline?: boolean;
  error?: string | null;
  className?: string;
  onRetry?: () => void;
  onClose: () => void;
  onCreate: (
    name: string,
    colorToken: TaskLabelColorToken,
    icon: TaskLabelIconName | null
  ) => Promise<ListLabelManagerLabel>;
  onRename: (label: ListLabelManagerLabel, name: string) => Promise<void>;
  onSetColor: (label: ListLabelManagerLabel, colorToken: TaskLabelColorToken) => Promise<void>;
  onSetIcon: (label: ListLabelManagerLabel, icon: TaskLabelIconName | null) => Promise<void>;
  onSetCustomIcon: (label: ListLabelManagerLabel, file: File | null) => Promise<void>;
  onArchive: (label: ListLabelManagerLabel) => Promise<void>;
  onRestore: (label: ListLabelManagerLabel) => Promise<void>;
  onRemove: (label: ListLabelManagerLabel) => Promise<void>;
};

type Editor =
  | { kind: "rename"; label: ListLabelManagerLabel; name: string; error?: string }
  | { kind: "color"; label: ListLabelManagerLabel; colorToken: TaskLabelColorToken }
  | { kind: "icon"; label: ListLabelManagerLabel; icon: TaskLabelIconName | null };

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function ColorOption({ colorToken }: { colorToken: TaskLabelColorToken }) {
  return (
    <span className="flex items-center gap-2">
      <LabelColorIcon colorToken={colorToken} />
      {TASK_LABEL_COLOR_NAMES[colorToken]}
    </span>
  );
}

function ListLabelManager({
  listName,
  labels,
  loading = false,
  pending = false,
  disabled = false,
  disabledReason,
  serverChangesOffline = false,
  error,
  className,
  onRetry,
  onClose,
  onCreate,
  onRename,
  onSetColor,
  onSetIcon,
  onSetCustomIcon,
  onArchive,
  onRestore,
  onRemove
}: ListLabelManagerProps) {
  const headingId = useId();
  const renameErrorId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rowActionRefs = useRef(new Map<string, HTMLButtonElement>());
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [name, setName] = useState("");
  const [colorToken, setColorToken] = useState<TaskLabelColorToken>("stone");
  const [icon, setIcon] = useState<TaskLabelIconName | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleteIntent, setDeleteIntent] = useState<ListLabelManagerLabel | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [customIconSaving, setCustomIconSaving] = useState<string | null>(null);
  const activeLabels = labels.filter((label) => !label.archived);
  const archivedLabels = labels.filter((label) => label.archived);
  const changesDisabled = disabled || loading || pending;
  // Only while the other changes stay available; otherwise `disabledReason` says why.
  const serverOnlyOffline = serverChangesOffline && !disabledReason;
  const deleteOfflineNoteId = `${headingId}-delete-offline`;

  function rememberRowAction(labelId: string, element: HTMLButtonElement | null) {
    if (element) rowActionRefs.current.set(labelId, element);
    else rowActionRefs.current.delete(labelId);
  }

  function focusRowAfterUpdate(labelId: string | null) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (labelId && rowActionRefs.current.get(labelId)) {
          rowActionRefs.current.get(labelId)?.focus();
        } else {
          headingRef.current?.focus();
        }
      });
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || deleteIntent) return;
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    if (editor) {
      const labelId = editor.label.id;
      setEditor(null);
      setLocalError(null);
      requestAnimationFrame(() => rowActionRefs.current.get(labelId)?.focus());
      return;
    }
    onClose();
  }

  async function createLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName || changesDisabled) return;
    setLocalError(null);
    try {
      const label = await onCreate(nextName, colorToken, icon);
      setName("");
      setColorToken("stone");
      setIcon(null);
      focusRowAfterUpdate(label.id);
    } catch (createError) {
      setLocalError(errorMessage(createError, "The List label could not be created."));
    }
  }

  async function saveEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || changesDisabled) return;
    setLocalError(null);
    try {
      if (editor.kind === "rename") {
        const nextName = editor.name.trim();
        if (!nextName) return;
        if (editor.error) setEditor({ ...editor, error: undefined });
        await onRename(editor.label, nextName);
      } else if (editor.kind === "color") {
        await onSetColor(editor.label, editor.colorToken);
      } else {
        await onSetIcon(editor.label, editor.icon);
      }
      const labelId = editor.label.id;
      setEditor(null);
      focusRowAfterUpdate(labelId);
    } catch (saveError) {
      const message = errorMessage(saveError, "The List label could not be updated.");
      if (editor.kind === "rename") {
        setEditor({ ...editor, error: message });
      } else {
        setLocalError(message);
      }
    }
  }

  async function saveCustomIcon(label: ListLabelManagerLabel, file: File | null) {
    if (changesDisabled || customIconSaving) return;
    setLocalError(null);
    setCustomIconSaving(label.id);
    try {
      await onSetCustomIcon(label, file);
    } catch (iconError) {
      setLocalError(errorMessage(iconError, "The custom label icon could not be saved."));
    } finally {
      setCustomIconSaving(null);
    }
  }

  async function archiveLabel(label: ListLabelManagerLabel) {
    if (changesDisabled) return;
    setLocalError(null);
    try {
      await onArchive(label);
      focusRowAfterUpdate(label.id);
    } catch (archiveError) {
      setLocalError(errorMessage(archiveError, "The List label could not be archived."));
    }
  }

  async function restoreLabel(label: ListLabelManagerLabel) {
    if (changesDisabled) return;
    setLocalError(null);
    try {
      await onRestore(label);
      focusRowAfterUpdate(label.id);
    } catch (restoreError) {
      setLocalError(errorMessage(restoreError, "The List label could not be restored."));
    }
  }

  async function permanentlyRemoveLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !deleteIntent ||
      !deleteIntent.archived ||
      deleteConfirmation !== deleteIntent.name ||
      changesDisabled
    ) {
      return;
    }
    const archivedIndex = archivedLabels.findIndex(({ id }) => id === deleteIntent.id);
    const focusLabel = archivedLabels[archivedIndex + 1] ?? archivedLabels[archivedIndex - 1];
    setLocalError(null);
    try {
      await onRemove(deleteIntent);
      setDeleteIntent(null);
      setDeleteConfirmation("");
      focusRowAfterUpdate(focusLabel?.id ?? activeLabels[0]?.id ?? null);
    } catch (removeError) {
      setLocalError(errorMessage(removeError, "The List label could not be permanently deleted."));
    }
  }

  return (
    <section
      role="dialog"
      aria-labelledby={headingId}
      className={className}
      onKeyDown={handleKeyDown}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="text-sm font-semibold outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          >
            {listName} labels
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Only tasks in {listName} can use these labels.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Close ${listName} labels`}
          title={`Close ${listName} labels`}
          disabled={pending}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>

      {error ? (
        <div className="grid gap-2">
          <InlineError>{error}</InlineError>
          {onRetry ? (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {localError && !deleteIntent ? <InlineError>{localError}</InlineError> : null}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading List labels…
        </p>
      ) : null}
      {disabledReason ? <p className="text-xs text-muted-foreground">{disabledReason}</p> : null}

      <form onSubmit={createLabel} className="grid gap-2 rounded-lg border border-border p-3">
        <h3 className="text-xs font-semibold">New label</h3>
        <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-end gap-2">
          <label className="grid gap-1 text-xs font-medium">
            Label color
            <Select
              value={colorToken}
              disabled={changesDisabled}
              onValueChange={(value) => {
                if (TASK_LABEL_COLOR_TOKENS.some((token) => token === value)) {
                  setColorToken(value as TaskLabelColorToken);
                }
              }}
            >
              <SelectTrigger size="sm" aria-label="New label color" className="min-w-9 px-2">
                <SelectValue className="inline-flex items-center">
                  <LabelColorIcon colorToken={colorToken} />
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {TASK_LABEL_COLOR_TOKENS.map((token) => (
                  <SelectItem key={token} value={token}>
                    <ColorOption colorToken={token} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid gap-1 text-xs font-medium">
            Label icon
            <Select
              value={icon ?? "__default__"}
              disabled={changesDisabled}
              onValueChange={(value) =>
                setIcon(value === "__default__" ? null : (value as TaskLabelIconName))
              }
            >
              <SelectTrigger size="sm" aria-label="New label icon" className="min-w-9 px-2">
                <SelectValue className="inline-flex items-center">
                  <LabelColorIcon colorToken={colorToken} icon={icon} />
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {TASK_LABEL_ICON_OPTIONS.map((option) => (
                  <SelectItem key={option.value ?? "default"} value={option.value ?? "__default__"}>
                    <span className="flex items-center gap-2">
                      <LabelColorIcon colorToken={colorToken} icon={option.value} />
                      {option.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid min-w-0 gap-1 text-xs font-medium">
            Label name
            <Input
              autoFocus
              value={name}
              maxLength={100}
              disabled={changesDisabled}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </label>
        </div>
        <Button type="submit" size="sm" disabled={changesDisabled || !name.trim()}>
          {pending ? "Creating…" : "Create label"}
        </Button>
      </form>

      <section aria-labelledby={`${headingId}-active`} className="grid gap-2">
        <h3 id={`${headingId}-active`} className="text-xs font-semibold">
          Active
        </h3>
        {!loading && activeLabels.length === 0 ? (
          <p className="text-sm text-muted-foreground">No labels in this List yet.</p>
        ) : null}
        {activeLabels.map((label) => (
          <div key={label.id} className="grid gap-2 rounded-lg border border-border p-2">
            <div className="flex min-h-11 items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <LabelColorIcon
                  colorToken={label.colorToken}
                  icon={label.icon}
                  customIconUrl={label.customIconUrl}
                />
                <span className="truncate">{label.name}</span>
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger
                  ref={(element) => rememberRowAction(label.id, element)}
                  className={buttonVariants({ variant: "ghost", size: "icon" })}
                  aria-label={`Manage ${label.name}`}
                  title={`Manage ${label.name}`}
                  disabled={changesDisabled}
                >
                  <EllipsisIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() => {
                      setLocalError(null);
                      setEditor({ kind: "rename", label, name: label.name });
                    }}
                  >
                    <PencilIcon />
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setLocalError(null);
                      setEditor({ kind: "color", label, colorToken: label.colorToken });
                    }}
                  >
                    <LabelColorIcon colorToken={label.colorToken} />
                    Change color
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setLocalError(null);
                      setEditor({ kind: "icon", label, icon: label.icon ?? null });
                    }}
                  >
                    <LabelColorIcon
                      colorToken={label.colorToken}
                      icon={label.icon}
                      customIconUrl={label.customIconUrl}
                    />
                    Change icon
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void archiveLabel(label)}>
                    <ArchiveIcon />
                    Archive
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {editor?.label.id === label.id ? (
              <form onSubmit={saveEditor} className="grid gap-2 border-t border-border pt-2">
                {editor.kind === "rename" ? (
                  <label className="grid gap-1 text-xs font-medium">
                    Label name
                    <Input
                      autoFocus
                      aria-label={`Rename ${label.name}`}
                      aria-describedby={editor.error ? renameErrorId : undefined}
                      value={editor.name}
                      maxLength={100}
                      disabled={changesDisabled}
                      onChange={(event) =>
                        setEditor({ ...editor, name: event.currentTarget.value })
                      }
                    />
                  </label>
                ) : editor.kind === "color" ? (
                  <label className="grid gap-1 text-xs font-medium">
                    Label color
                    <Select
                      value={editor.colorToken}
                      disabled={changesDisabled}
                      onValueChange={(value) => {
                        if (TASK_LABEL_COLOR_TOKENS.some((token) => token === value)) {
                          setEditor({ ...editor, colorToken: value as TaskLabelColorToken });
                        }
                      }}
                    >
                      <SelectTrigger autoFocus aria-label={`Color for ${label.name}`}>
                        <SelectValue>
                          <ColorOption colorToken={editor.colorToken} />
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent align="start">
                        {TASK_LABEL_COLOR_TOKENS.map((token) => (
                          <SelectItem key={token} value={token}>
                            <ColorOption colorToken={token} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                ) : (
                  <>
                    <label className="grid gap-1 text-xs font-medium">
                      Label icon
                      <Select
                        value={editor.icon ?? "__default__"}
                        disabled={changesDisabled}
                        onValueChange={(value) =>
                          setEditor({
                            ...editor,
                            icon: value === "__default__" ? null : (value as TaskLabelIconName)
                          })
                        }
                      >
                        <SelectTrigger autoFocus aria-label={`Icon for ${label.name}`}>
                          <SelectValue>
                            <span className="flex items-center gap-2">
                              <LabelColorIcon
                                colorToken={label.colorToken}
                                icon={editor.icon}
                                customIconUrl={label.customIconUrl}
                              />
                              {TASK_LABEL_ICON_OPTIONS.find(
                                (option) => option.value === editor.icon
                              )?.label ?? "Tag"}
                            </span>
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent align="start">
                          {TASK_LABEL_ICON_OPTIONS.map((option) => (
                            <SelectItem
                              key={option.value ?? "default"}
                              value={option.value ?? "__default__"}
                            >
                              <span className="flex items-center gap-2">
                                <LabelColorIcon colorToken={label.colorToken} icon={option.value} />
                                {option.label}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </label>
                    <CustomIconField
                      subject="label"
                      hasCustomIcon={Boolean(label.customIconUrl)}
                      saving={customIconSaving === label.id}
                      disabled={changesDisabled || serverOnlyOffline || Boolean(customIconSaving)}
                      note={
                        disabledReason ??
                        (serverOnlyOffline
                          ? "Connect to the internet to change a custom label icon."
                          : null)
                      }
                      preview={
                        <LabelColorIcon
                          colorToken={label.colorToken}
                          icon={editor.icon}
                          customIconUrl={label.customIconUrl}
                          className="size-8"
                        />
                      }
                      onSelect={(file) => void saveCustomIcon(label, file)}
                      onRemove={() => void saveCustomIcon(label, null)}
                    />
                  </>
                )}
                {editor.kind === "rename" && editor.error ? (
                  <InlineError id={renameErrorId}>{editor.error}</InlineError>
                ) : null}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      setEditor(null);
                      setLocalError(null);
                      requestAnimationFrame(() => rowActionRefs.current.get(label.id)?.focus());
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    aria-live="polite"
                    disabled={
                      changesDisabled ||
                      (editor.kind === "rename"
                        ? !editor.name.trim() || editor.name.trim() === label.name
                        : editor.kind === "color"
                          ? editor.colorToken === label.colorToken
                          : editor.icon === (label.icon ?? null))
                    }
                  >
                    {pending
                      ? "Saving…"
                      : editor.kind === "rename" && editor.error
                        ? "Retry save"
                        : "Save"}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        ))}
      </section>

      {archivedLabels.length > 0 ? (
        <section aria-labelledby={`${headingId}-archived`} className="grid gap-2">
          <h3 id={`${headingId}-archived`} className="text-xs font-semibold">
            Archived
          </h3>
          {serverOnlyOffline ? (
            <p id={deleteOfflineNoteId} className="text-xs text-muted-foreground">
              Deleting a label permanently needs a connection.
            </p>
          ) : null}
          {archivedLabels.map((label) => (
            <div
              key={label.id}
              className="grid gap-2 rounded-lg border border-border p-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            >
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <LabelColorIcon
                  colorToken={label.colorToken}
                  icon={label.icon}
                  customIconUrl={label.customIconUrl}
                />
                <span className="truncate">{label.name}</span>
              </span>
              <div className="grid gap-2 sm:flex">
                <Button
                  ref={(element) => rememberRowAction(label.id, element)}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={changesDisabled}
                  onClick={() => void restoreLabel(label)}
                >
                  <RotateCcwIcon />
                  Restore
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={changesDisabled || serverOnlyOffline}
                  {...(serverOnlyOffline
                    ? { focusableWhenDisabled: true, "aria-describedby": deleteOfflineNoteId }
                    : null)}
                  onClick={(event) => {
                    deleteTriggerRef.current = event.currentTarget;
                    setLocalError(null);
                    setDeleteIntent(label);
                    setDeleteConfirmation("");
                  }}
                >
                  <Trash2Icon />
                  Delete permanently
                </Button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      <Dialog
        open={Boolean(deleteIntent)}
        dismissible={!pending}
        onOpenChange={(open) => {
          if (open || pending) return;
          setDeleteIntent(null);
          setDeleteConfirmation("");
          const trigger = deleteTriggerRef.current;
          requestAnimationFrame(() => {
            if (trigger?.isConnected) trigger.focus();
          });
        }}
      >
        <DialogContent role="alertdialog" className="max-w-md">
          <form onSubmit={permanentlyRemoveLabel}>
            <DialogHeader>
              <DialogTitle>Permanently delete this List label?</DialogTitle>
              <DialogDescription>
                Assignments will be removed, but no task will be deleted. This cannot be undone.
                Type the full label name to confirm.
              </DialogDescription>
            </DialogHeader>
            {localError ? <InlineError>{localError}</InlineError> : null}
            <label className="mt-4 grid gap-1 text-sm font-medium">
              Label name
              <Input
                autoFocus
                value={deleteConfirmation}
                disabled={pending}
                autoComplete="off"
                onChange={(event) => setDeleteConfirmation(event.currentTarget.value)}
              />
            </label>
            <DialogFooter className="mt-5">
              <DialogClose disabled={pending} className={buttonVariants({ variant: "outline" })}>
                Cancel
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  !deleteIntent ||
                  !deleteIntent.archived ||
                  deleteConfirmation !== deleteIntent.name ||
                  changesDisabled
                }
              >
                {pending ? "Deleting…" : "Delete label permanently"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export { ListLabelManager };
