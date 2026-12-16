"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { Bookmark, Check, Pencil, Star, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { isComposingKey, mergeLabelLayers } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { DEFAULT_LABELS, useDataGridLabels, type DataGridViewsLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridViews, type UseDataGridViewsOptions } from "./use-data-grid-views";
import { MAX_VIEWS, MAX_VIEW_FILE_LENGTH, MAX_VIEW_NAME_LENGTH, VIEW_LIMITS, type DataGridView } from "./view-state";

/** Props for {@link DataGridViews}: the options of {@link useDataGridViews} plus styling. */
export type DataGridViewsProps = UseDataGridViewsOptions & {
  className?: string | undefined;
  /** Overrides for the menu's strings, merged key by key over the grid's `labels.views`, which sit over the built-in English defaults. */
  labels?: { [K in keyof DataGridViewsLabels]?: DataGridViewsLabels[K] | undefined } | undefined;
};

function ViewRow({
  view,
  active,
  isDefault,
  labels,
  onSelect,
  onSetDefault,
  onRename,
  onDelete,
  onAfterDelete,
}: {
  view: DataGridView;
  active: boolean;
  isDefault: boolean;
  labels: DataGridViewsLabels;
  onSelect: () => void;
  onSetDefault: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onAfterDelete: () => void;
}) {
  const renameButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(view.name);
  const [confirming, setConfirming] = useState(false);

  const stopEditing = () => {
    setEditing(false);
    requestAnimationFrame(() => renameButton.current?.focus());
  };
  const commitRename = () => {
    stopEditing();
    if (name.trim() !== "" && name.trim() !== view.name) onRename(name);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      stopEditing();
    }
  };

  if (editing) {
    return (
      <li>
        <InputGroup>
          <InputGroupInput value={name} maxLength={MAX_VIEW_NAME_LENGTH} aria-label={labels.rename(view.name)} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} />
          <InputGroupAddon align="inline-end">
            <InputGroupButton variant="secondary" onClick={commitRename}>
              {labels.confirmRename}
            </InputGroupButton>
            <InputGroupButton onClick={stopEditing}>{labels.cancel}</InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </li>
    );
  }

  return (
    <li data-active={active ? "" : undefined}>
      <ButtonGroup className="w-full">
      <Button type="button" variant="outline" size="sm" className="min-w-0 flex-1 justify-start" aria-current={active ? "true" : undefined} onClick={onSelect}>
        {active ? <Check /> : null}
        <span className="truncate" title={view.name}>{view.name}</span>
      </Button>
      <Button type="button" variant="outline" size="icon-sm" aria-pressed={isDefault} aria-label={isDefault ? labels.unsetDefault(view.name) : labels.setDefault(view.name)} onClick={onSetDefault}>
        <Star className={cn(isDefault && "fill-current")} />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        ref={renameButton}
        aria-label={labels.rename(view.name)}
        onClick={() => {
          setName(view.name);
          setEditing(true);
        }}
      >
        <Pencil />
      </Button>
      <Button
        type="button"
        variant={confirming ? "destructive" : "outline"}
        size="icon-sm"
        aria-label={confirming ? labels.confirmDelete(view.name) : labels.delete(view.name)}
        onBlur={() => setConfirming(false)}
        onClick={() => {
          if (!confirming) return setConfirming(true);
          onDelete();
          onAfterDelete();
        }}
      >
        <Trash2 />
      </Button>
      </ButtonGroup>
    </li>
  );
}

/**
 * Toolbar popover to pick, save, update, rename, delete, default, export, and import grid views.
 * Place it inside the grid provider, for example in `DataGridToolbar`. It takes the options of
 * {@link useDataGridViews}.
 */
export function DataGridViews({ className, labels: labelOverrides, ...options }: DataGridViewsProps) {
  const gridLabels = useDataGridLabels();
  const labels = mergeLabelLayers<DataGridViewsLabels>(DEFAULT_LABELS.views, gridLabels.views, labelOverrides);
  const views = useDataGridViews(options);
  const [newName, setNewName] = useState("");
  const [fileText, setFileText] = useState("");
  const [message, setMessage] = useState({ text: "", id: 0 });
  const [problem, setProblem] = useState("");
  const nameField = useRef<HTMLInputElement>(null);
  const { activeView } = views;
  const announce = (text: string) => {
    setProblem("");
    setMessage((previous) => ({ text, id: previous.id + 1 }));
  };
  const fail = (text: string) => {
    setProblem(text);
    setMessage((previous) => ({ text, id: previous.id + 1 }));
  };
  const focusNameField = () => requestAnimationFrame(() => nameField.current?.focus());
  const atLimit = views.views.length >= MAX_VIEWS;
  const canSave = !views.loading && views.failed !== "load" && !atLimit && !views.overLimit && newName.trim() !== "";

  const save = () => {
    if (!canSave) return;
    const saved = views.saveView(newName);
    if (!saved) return;
    setNewName("");
    announce(labels.saved(saved.name));
  };
  const onSaveKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event) || event.key !== "Enter") return;
    event.preventDefault();
    save();
  };
  const runImport = () => {
    const result = views.importView(fileText, { name: labels.importedName });
    if (result.ok) {
      setFileText("");
      announce(labels.imported(result.view.name, result.dropped));
      focusNameField();
    } else {
      fail(labels.importFailed(result.reason));
    }
  };

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button type="button" variant="outline" size="sm" className={cn("relative", className)} data-modified={views.modified ? "" : undefined}>
            <Bookmark />
            <span className="max-w-40 truncate" title={activeView?.name}>{activeView?.name ?? labels.views}</span>
            {views.modified ? <Badge variant="secondary">{labels.modified}</Badge> : null}
          </Button>
        }
      />
      <PopoverContent align="start" className="flex max-h-(--available-height) w-80 flex-col overflow-hidden p-0" aria-label={labels.views}>
        <div data-grid-views="" className="flex min-h-0 flex-col gap-3 overflow-y-auto p-3 supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-6 scroll-py-6">
          {views.loading ? <p className="text-muted-foreground">{labels.loading}</p> : null}
          {views.failed ? (
            <div role="alert" className="flex items-center justify-between gap-2 text-destructive">
              <span>{views.failed === "load" ? labels.loadFailed : labels.saveFailed}</span>
              <Button type="button" size="sm" variant="outline" onClick={views.retry}>
                {labels.retry}
              </Button>
            </div>
          ) : null}
          {!views.loading && views.failed !== "load" && views.views.length === 0 ? <p className="text-muted-foreground">{labels.empty}</p> : null}
          {views.views.length > 0 ? (
            <ul className="flex flex-col gap-1" aria-label={labels.views}>
              {views.views.map((view) => (
                <ViewRow
                  key={view.id}
                  view={view}
                  active={view.id === views.activeViewId}
                  isDefault={view.id === views.defaultViewId}
                  labels={labels}
                  onSelect={() => {
                    views.selectView(view.id);
                    announce(labels.applied(view.name));
                  }}
                  onSetDefault={() => views.setDefaultView(view.id === views.defaultViewId ? null : view.id)}
                  onRename={(name) => {
                    if (views.renameView(view.id, name)) announce(labels.renamed(name.trim()));
                  }}
                  onDelete={() => {
                    if (views.deleteView(view.id)) announce(labels.deleted(view.name));
                  }}
                  onAfterDelete={focusNameField}
                />
              ))}
            </ul>
          ) : null}
          {activeView && views.modified ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-h-7 min-w-0 py-1 text-start whitespace-normal wrap-break-word"
              disabled={views.overLimit !== false}
              onClick={() => {
                if (views.updateView()) {
                  announce(labels.updated(activeView.name));
                  focusNameField();
                }
              }}
            >
              {labels.updateActive(activeView.name)}
            </Button>
          ) : null}
          <InputGroup className="has-disabled:bg-transparent has-disabled:opacity-100 dark:has-disabled:bg-input/30">
            <InputGroupInput ref={nameField} value={newName} maxLength={MAX_VIEW_NAME_LENGTH} placeholder={labels.newViewName} aria-label={labels.newViewName} onChange={(e) => setNewName(e.target.value)} onKeyDown={onSaveKeyDown} />
            <InputGroupAddon align="inline-end">
              <InputGroupButton variant="secondary" disabled={!canSave} onClick={save}>
                {labels.saveNew}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <div className="flex flex-col gap-1.5">
            <Textarea
              value={fileText}
              onChange={(e) => setFileText(e.target.value)}
              maxLength={MAX_VIEW_FILE_LENGTH * 2}
              aria-label={labels.fileLabel}
              spellCheck={false}
              rows={4}
              className="max-h-40 resize-y font-mono text-xs"
            />
            <ButtonGroup>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!activeView}
                onClick={() => {
                  const text = views.exportView();
                  if (text === null) return fail(labels.exportTooLarge);
                  setFileText(text);
                  announce(labels.exported);
                }}
              >
                {labels.exportView}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={fileText.trim() === ""} onClick={runImport}>
                {labels.importView}
              </Button>
            </ButtonGroup>
          </div>
          {atLimit ? <p className="text-muted-foreground">{labels.limit(MAX_VIEWS)}</p> : null}
          {views.overLimit ? <p className="text-muted-foreground">{labels.overLimit(views.overLimit, VIEW_LIMITS)}</p> : null}
          {problem ? <p className="text-destructive">{problem}</p> : null}
          <p role="status" className="sr-only">
            {/* a trailing no-break space on every second message makes a repeated text change, so it is announced again */}
            {message.text}
            {message.id % 2 === 0 ? " " : ""}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
