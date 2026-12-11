"use client";

import { createContext, useCallback, useContext, useId, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";

/** Maps a MIME type to the file extensions that count as a match, e.g. `{ "text/csv": [".csv"] }`. */
export type DropzoneAccept = Record<string, string[]>;

/** The extensions `accept` lists once each, or its MIME types when it lists no extension. */
export function acceptedTypeNames(accept: DropzoneAccept): string[] {
  const extensions = [...new Set(Object.values(accept).flat())];
  return extensions.length > 0 ? extensions : Object.keys(accept);
}

/** The MIME types and extensions of `accept` for a native file input's `accept` attribute. */
function inputAcceptValue(accept: DropzoneAccept): string | undefined {
  const tokens = [...new Set([...Object.keys(accept), ...Object.values(accept).flat()])];
  return tokens.length > 0 ? tokens.join(",") : undefined;
}

/** One reason a file was rejected; a file can carry more than one. */
export type DropzoneRejectionReason = "accept" | "maxSize" | "minSize" | "maxFiles";

/** A file `Dropzone` rejected, with every rule it failed. */
export type DropzoneRejection = { file: File; reasons: DropzoneRejectionReason[] };

/** True when `file` matches `accept` by MIME type (exact or `type/*` wildcard) or by extension. */
export function matchesAccept(file: File, accept: DropzoneAccept): boolean {
  if (Object.keys(accept).length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  for (const [rawMime, extensions] of Object.entries(accept)) {
    const mime = rawMime.toLowerCase();
    if (mime === "*/*") return true;
    if (mime.endsWith("/*") && type.startsWith(mime.slice(0, -1))) return true;
    if (type !== "" && type === mime) return true;
    if (extensions.some((ext) => ext !== "" && name.endsWith((ext.startsWith(".") ? ext : `.${ext}`).toLowerCase()))) return true;
  }
  return false;
}

/** Options for {@link filterFiles}. */
export type FilterFilesOptions = {
  accept?: DropzoneAccept | undefined;
  maxSize?: number | undefined;
  minSize?: number | undefined;
  maxFiles?: number | undefined;
};

/** Result of {@link filterFiles}. */
export type FilterFilesResult = { accepted: File[]; rejections: DropzoneRejection[] };

/**
 * Splits `files` into accepted and rejected by `accept` (MIME or extension), `minSize`/`maxSize`
 * (bytes), and `maxFiles` (a count over the limit rejects the excess files, keeping file order).
 */
export function filterFiles(files: readonly File[], options: FilterFilesOptions = {}): FilterFilesResult {
  const { accept, maxSize, minSize, maxFiles } = options;
  const accepted: File[] = [];
  const rejections: DropzoneRejection[] = [];

  for (const file of files) {
    const reasons: DropzoneRejectionReason[] = [];
    if (accept && !matchesAccept(file, accept)) reasons.push("accept");
    if (maxSize !== undefined && file.size > maxSize) reasons.push("maxSize");
    if (minSize !== undefined && file.size < minSize) reasons.push("minSize");
    if (reasons.length > 0) {
      rejections.push({ file, reasons });
      continue;
    }
    accepted.push(file);
  }

  // a NaN limit fails closed like a negative one: every compare with NaN is false, and splice reads NaN as 0
  if (maxFiles !== undefined && !(accepted.length <= maxFiles)) {
    for (const file of accepted.splice(Math.max(0, maxFiles))) rejections.push({ file, reasons: ["maxFiles"] });
  }

  return { accepted, rejections };
}

type DropzoneContextValue = {
  files?: File[] | undefined;
  isDragActive: boolean;
  disabled: boolean;
  accept?: DropzoneAccept | undefined;
  maxSize?: number | undefined;
  formatSize: (bytes: number) => string;
};

const DropzoneContext = createContext<DropzoneContextValue | null>(null);

function useDropzoneContext(component: string): DropzoneContextValue {
  const context = useContext(DropzoneContext);
  if (!context) throw new Error(`${component} must be rendered inside <Dropzone>`);
  return context;
}

function defaultDescription(typeNames: string[], maxSize: number | undefined, formatSize: (bytes: number) => string): string {
  const types = typeNames.length > 0 ? `Accepted file types: ${typeNames.join(", ")}.` : "All file types accepted.";
  return maxSize === undefined ? types : `${types} Up to ${formatSize(maxSize)}.`;
}

/** Props for {@link Dropzone}. */
export type DropzoneProps = {
  className?: string | undefined;
  children?: ReactNode | undefined;
  /** MIME-to-extensions map filtering which files are accepted; omit to accept every file. */
  accept?: DropzoneAccept | undefined;
  /** Maximum number of files accepted per drop/pick; also sets the file input's `multiple` (true unless this is 1). Default unlimited. A negative or `NaN` value rejects every file. */
  maxFiles?: number | undefined;
  /** Maximum file size in bytes. */
  maxSize?: number | undefined;
  /** Minimum file size in bytes. */
  minSize?: number | undefined;
  disabled?: boolean | undefined;
  /** Called with accepted files and any rejections after a drop or a file-picker selection. */
  onDrop?: ((acceptedFiles: File[], rejections: DropzoneRejection[]) => void) | undefined;
  /** Currently held files, for `DropzoneContent`'s default rendering. */
  files?: File[] | undefined;
  /** Screen-reader description of the accepted file types and the size limit. Default: an English text built from `accept` and `maxSize`. */
  accessibleDescription?: string | undefined;
  /** Accessible name for the drop surface. */
  "aria-label"?: string | undefined;
  /** Id of the element that names the drop surface; used instead of `aria-label` when both are set. */
  "aria-labelledby"?: string | undefined;
  /** Single-row layout (icon + content inline) instead of the tall centered box — for reuse in a compact spot, e.g. next to an existing preview. Default false. */
  compact?: boolean | undefined;
  /** Formats a byte count for the size limit and the held files. Default: "1.5 MB" in English number format. */
  formatSize?: ((bytes: number) => string) | undefined;
};

/**
 * Dependency-free file drop zone: native HTML5 drag-and-drop plus a hidden file input, no
 * react-dropzone. Renders `children` (default {@link DropzoneEmptyState} and
 * {@link DropzoneContent}) inside a focusable `role="button"` surface. Click or Enter/Space opens
 * the native picker; a drag-enter/leave depth counter keeps the active state from flickering when
 * the pointer crosses a child element.
 */
export function Dropzone(props: DropzoneProps): ReactNode {
  const { className, children, accept, maxFiles, maxSize, minSize, disabled = false, onDrop, files, accessibleDescription, compact = false, formatSize = formatBytes, ...rest } = props;
  const [isDragActive, setIsDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const typeNames = accept ? acceptedTypeNames(accept) : [];

  const emit = useCallback(
    (picked: FileList | null) => {
      if (!picked || picked.length === 0) return;
      const { accepted, rejections } = filterFiles(Array.from(picked), { accept, maxSize, minSize, maxFiles });
      onDrop?.(accepted, rejections);
    },
    [accept, maxSize, minSize, maxFiles, onDrop],
  );

  const openPicker = useCallback(() => {
    if (disabled) return;
    inputRef.current?.click();
  }, [disabled]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      openPicker();
    },
    [openPicker],
  );

  const onDragEnter = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (disabled) return;
      dragDepthRef.current += 1;
      setIsDragActive(true);
    },
    [disabled],
  );

  const onDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
    },
    [],
  );

  const onDragLeave = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDragActive(false);
    },
    [],
  );

  const onDropHandler = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      dragDepthRef.current = 0;
      setIsDragActive(false);
      if (disabled) return;
      emit(event.dataTransfer?.files ?? null);
    },
    [disabled, emit],
  );

  return (
    <DropzoneContext.Provider value={{ files, isDragActive, disabled, accept, maxSize, formatSize }}>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-label={rest["aria-label"]}
        aria-labelledby={rest["aria-labelledby"]}
        aria-describedby={`${inputId}-description`}
        onClick={openPicker}
        onKeyDown={onKeyDown}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDropHandler}
        data-drag-active={isDragActive || undefined}
        data-disabled={disabled || undefined}
        className={cn(
          "flex w-full cursor-pointer rounded-md border border-dashed border-input outline-none transition-colors",
          compact
            ? "min-h-9 flex-row items-center gap-2 px-2 py-1.5 text-start"
            : "min-h-40 flex-col items-center justify-center gap-2 p-6 text-center",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 forced-colors:focus-visible:outline-solid forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[Highlight]",
          isDragActive && "border-primary bg-primary/5 ring-2 ring-primary/20",
          disabled && "cursor-not-allowed opacity-50",
          className,
        )}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          className="hidden"
          disabled={disabled}
          multiple={maxFiles !== 1}
          accept={accept ? inputAcceptValue(accept) : undefined}
          // input.click() bubbles a real click back up to this element's own onClick=openPicker —
          // without stopping it here, opening the picker fires it a second time.
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            emit(event.target.files);
            event.target.value = "";
          }}
        />
        <span id={`${inputId}-description`} className="sr-only">
          {accessibleDescription ?? defaultDescription(typeNames, maxSize, formatSize)}
        </span>
        {children ?? (
          <>
            <DropzoneEmptyState />
            <DropzoneContent />
          </>
        )}
      </div>
    </DropzoneContext.Provider>
  );
}

/** A byte count as "512 KB" or "1.5 MB": one decimal below 10, whole numbers above. */
function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // pinned locale keeps server and client HTML equal; formatSize localizes
  return `${value.toLocaleString("en-US", { maximumFractionDigits: unit && value < 10 ? 1 : 0 })} ${units[unit]}`;
}

/** Props for {@link DropzoneEmptyState}. */
export type DropzoneEmptyStateProps = { title?: string | undefined; description?: string | undefined };

/** Default idle-state contents of {@link Dropzone}: icon, title, and an accepted-types/size caption. */
export function DropzoneEmptyState(props: DropzoneEmptyStateProps): ReactNode {
  const { title = "Upload a file", description } = props;
  const { files, accept, maxSize, formatSize } = useDropzoneContext("DropzoneEmptyState");
  const typeNames = accept ? acceptedTypeNames(accept) : [];
  if (files && files.length > 0) return null;

  const caption =
    description ??
    [
      "Drag and drop or click to upload",
      typeNames.length > 0 ? typeNames.join(", ") : undefined,
      maxSize !== undefined ? `up to ${formatSize(maxSize)}` : undefined,
    ]
      .filter(Boolean)
      .join(" — ");

  return (
    <>
      <Upload className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="text-xs text-muted-foreground">{caption}</p>
    </>
  );
}

/** Props for {@link DropzoneContent}. */
export type DropzoneContentProps = { children?: ReactNode | undefined };

/** Default held-files contents of {@link Dropzone}: one line per file in `files`, hidden until `files` is non-empty. */
export function DropzoneContent(props: DropzoneContentProps): ReactNode {
  const { children } = props;
  const { files, formatSize } = useDropzoneContext("DropzoneContent");
  if (!files || files.length === 0) return null;
  if (children) return <>{children}</>;

  return (
    <ul className="flex w-full flex-col gap-1 text-start">
      {files.map((file, index) => (
        <li key={`${file.name}-${index}`} className="truncate text-sm text-foreground">
          <span>{file.name}</span> <span className="text-xs text-muted-foreground">({formatSize(file.size)})</span>
        </li>
      ))}
    </ul>
  );
}
