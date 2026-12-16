"use client";

import { useEffect, useRef, useState } from "react";
import { DEFAULT_LABELS } from "@/registry/default/blocks/data-grid/data-grid";
import type { ImportRejectedCell } from "./build-imported-rows";
import { IMPORT_PREVIEW_ROW_COUNT, type BuildImportOptions, type ImportBuildResult } from "./use-data-grid-import";

/** The cells a build would clear: a count and the distinct reasons per grid column, and the reason per preview cell keyed `row:importColumn`. */
export type ImportReview = { counts: ReadonlyMap<string, number>; reasons: ReadonlyMap<string, readonly string[]>; cells: ReadonlyMap<string, string> };

/** Distinct reasons a column badge lists. */
const MAX_COLUMN_REASONS = 3;

export function reviewOf(rejected: readonly ImportRejectedCell[], reasonOf: (cell: ImportRejectedCell) => string = (cell) => cell.message ?? ""): ImportReview {
  const counts = new Map<string, number>();
  const reasons = new Map<string, string[]>();
  const cells = new Map<string, string>();
  for (const cell of rejected) {
    const { gridColumnId, rowIndex, importColumnIndex } = cell;
    counts.set(gridColumnId, (counts.get(gridColumnId) ?? 0) + 1);
    const reason = reasonOf(cell);
    const listed = reasons.get(gridColumnId) ?? [];
    if (reason !== "" && listed.length < MAX_COLUMN_REASONS && !listed.includes(reason)) reasons.set(gridColumnId, [...listed, reason]);
    if (rowIndex < IMPORT_PREVIEW_ROW_COUNT) cells.set(`${rowIndex}:${importColumnIndex}`, reason);
  }
  return { counts, reasons, cells };
}

export type ReviewBuild = <TData>(options: BuildImportOptions<TData>) => Promise<ImportBuildResult<TData> | null>;

/** What {@link useImportReview} reviews: the build options, the reason text of a cell, the rows the review belongs to, and whether to wait. */
export type ImportReviewOptions<TData> = {
  options: Omit<BuildImportOptions<TData>, "createRow" | "signal"> | null;
  reasonOf: (cell: ImportRejectedCell) => string;
  rows: unknown;
  paused?: boolean | undefined;
};

/**
 * Runs the import build on every mapping change, with empty base rows and without `processImportRows`, `checkImport`,
 * and `validateRow`, so the mapping step can show the cells the import would clear. A newer mapping aborts the older run;
 * the last review stays, marked `pending`, until it answers. `paused` starts no run and keeps the last review.
 */
export function useImportReview<TData>(build: ReviewBuild, { options, reasonOf, rows, paused = false }: ImportReviewOptions<TData>): { review: ImportReview | null; pending: boolean } {
  // keyed on the rows: a review of other rows (a new file, sheet, delimiter, or header row) never shows
  const [review, setReview] = useState<{ rows: unknown; options: unknown; value: ImportReview | null } | null>(null);
  // inline labels give a new reasonOf on each parent render; the build reads the latest instead of restarting
  const reasonOfRef = useRef(reasonOf);
  useEffect(() => {
    reasonOfRef.current = reasonOf;
  });
  useEffect(() => {
    if (!options || paused) return;
    const controller = new AbortController();
    const answer = (value: ImportReview | null) => {
      if (!controller.signal.aborted) setReview({ rows, options, value });
    };
    // empty base rows, since the user's createRow can count its calls
    void build<TData>({ ...options, createRow: () => ({}) as TData, signal: controller.signal }).then(
      (result) => answer(result && reviewOf(result.rejected, reasonOfRef.current)),
      () => answer(null),
    );
    return () => controller.abort();
  }, [build, options, rows, paused]);
  if (!options || !review || review.rows !== rows) return { review: null, pending: false };
  return { review: review.value, pending: !paused && review.options !== options };
}

/** True when `label` is not the default `importRejectedCells` text; digits are ignored, since the grid formats the count in its locale. */
export function translatesRejectedCells(label: (count: number) => string): boolean {
  const withoutDigits = (text: string) => text.replace(/\p{N}/gu, "");
  return withoutDigits(label(1)) !== withoutDigits(DEFAULT_LABELS.io.importRejectedCells(1));
}
