import { page, server } from "vitest/browser";

/** The audit paints each kind of line in a half transparent color of its own: a pixel names its line, and a line drawn twice is stronger. */
export const LINE_COLORS_CSS = `
  [data-line-audit] { --background: white; --color-background: white; --border: rgb(255 0 0 / 50%); --color-border: rgb(255 0 0 / 50%); --grid-column-border: rgb(0 0 255 / 50%); --primary: rgb(90 90 90); --color-primary: rgb(90 90 90); --destructive: rgb(255 0 0); --color-destructive: rgb(255 0 0); }
  [data-line-audit] :is([role="grid"], [role="treegrid"]) { border-color: rgb(0 255 0); border-radius: 0; scrollbar-width: none; }
  [data-line-audit] * { color: transparent !important; transition: none !important; }
  [data-line-audit] [data-grid-pin-shadow] { display: none; }
  [data-line-audit] svg, [data-line-audit] input { visibility: hidden; }
`;

const NONE = 0;
const COLUMN_LINE = 1;
const ROW_LINE = 2;
const FRAME = 3;
const DRAWN_TWICE = 4;

type Run = { start: number; end: number; kinds: Set<number> };
export type LineImage = { width: number; height: number; scale: number; origin: DOMRect; at: (x: number, y: number) => number; drawnTwice: (x: number, y: number) => boolean };

async function decodePng(base64: string): Promise<ImageData> {
  const img = new Image();
  img.src = `data:image/png;base64,${base64}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function kindOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  if (max - Math.min(r, g, b) < 60) return NONE;
  if (max === g) return FRAME;
  // one layer of a half transparent line leaves a difference of about 127, two leave 191
  return (max === b ? COLUMN_LINE : ROW_LINE) | (max - Math.min(r, g, b) > 160 ? DRAWN_TWICE : 0);
}

/** Captures the grid and names the line kind of each device pixel. */
export async function captureLines(grid: HTMLElement): Promise<LineImage> {
  const origin = grid.getBoundingClientRect();
  const { data, width, height } = await decodePng(await page.screenshot({ element: grid, save: false }));
  const kinds = new Uint8Array(width * height);
  for (let i = 0; i < kinds.length; i++) kinds[i] = kindOf(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  return { width, height, scale: width / origin.width, origin, at: (x, y) => kinds[y * width + x]! & 3, drawnTwice: (x, y) => kinds[y * width + x]! > 3 };
}

function runsOf(length: number, kindAt: (i: number) => number): Run[] {
  const runs: Run[] = [];
  let open: Run | undefined;
  for (let i = 0; i < length; i++) {
    const kind = kindAt(i);
    if (kind === NONE) open = undefined;
    else if (open) {
      open.end = i + 1;
      open.kinds.add(kind);
    } else runs.push((open = { start: i, end: i + 1, kinds: new Set([kind]) }));
  }
  return runs;
}

/** `open`: a row that draws only the column lines of its marker and pinned cells, because its text or bar runs across the columns. */
type Band = { name: string; row: HTMLElement; part: "header" | "row" | "open"; top: number; bottom: number };

/** The parts of the rows that no other row covers, in device pixels. */
function visibleBands(grid: HTMLElement, image: LineImage): Band[] {
  const { origin, scale } = image;
  const probeX = origin.left + 6;
  return [...grid.querySelectorAll<HTMLElement>("[role='row']")].flatMap((row, i) => {
    const rect = row.getBoundingClientRect();
    const shows = (y: number) => y > origin.top && y < origin.bottom && document.elementFromPoint(probeX, y)?.closest("[role='row']") === row;
    const middle = rect.top + rect.height / 2;
    if (rect.height < 4 || !shows(middle) || !shows(rect.top + 1.5) || !shows(rect.bottom - 1.5)) return [];
    const isHeader = row.querySelector("[role='columnheader']") !== null;
    const isOpen = row.hasAttribute("data-spare-row") || row.hasAttribute("data-grid-group-row") || row.querySelector("[data-column-id]") === null;
    const label = row.closest("[data-grid-pinned-row-band]") ? "pinned " : row.hasAttribute("data-spare-row") ? "spare " : isHeader ? "header " : "";
    return [{ name: `${label}row ${row.getAttribute("aria-rowindex") ?? i}`, row, part: isHeader ? "header" : isOpen ? "open" : "row", top: Math.round((rect.top - origin.top) * scale), bottom: Math.round((rect.bottom - origin.top) * scale) }];
  });
}

export type LineFault = string;

/** The lines that the boxes of the cells and rows ask for but the picture lacks: a line that no row draws leaves no trace in the picture. */
function findMissingLines(bands: readonly Band[], image: LineImage, lineWidth: number): LineFault[] {
  const { origin, scale, width, height, at } = image;
  const isRtl = getComputedStyle(bands[0]!.row).direction === "rtl";
  // the line ends at the edge, or the frame or the line of a band starts there
  const lineNear = (edge: number, length: number, size: number, kindAt: (i: number) => number) => {
    // Firefox cuts the picture of a grid that ends inside a device pixel, and the frame with it
    if (length < Math.ceil(size * devicePixelRatio - 0.01) && edge + lineWidth >= length) return true;
    for (let i = Math.max(0, edge - lineWidth - 1); i <= Math.min(length - 1, edge + lineWidth); i++) if (kindAt(i) !== NONE) return true;
    return false;
  };
  return bands.flatMap((band) => {
    const middle = Math.floor((band.top + band.bottom) / 2);
    const clientY = origin.top + middle / scale;
    const cells = [...band.row.querySelectorAll<HTMLElement>("[role='gridcell'], [role='columnheader'], [role='rowheader']")];
    return cells.flatMap((cell) => {
      const rect = cell.getBoundingClientRect();
      const shows = (x: number) => x > origin.left && x < origin.right && cell.contains(document.elementFromPoint(x, clientY));
      const [startX, endX] = isRtl ? [rect.right, rect.left] : [rect.left, rect.right];
      const inward = isRtl ? 3 : -3;
      const faults: LineFault[] = [];
      const columnLineAt = (x: number) => lineNear(Math.round((x - origin.left) * scale), width, origin.width, (px) => at(px, middle));
      if (band.part !== "open" && shows(endX + inward) && !columnLineAt(endX)) faults.push(`${band.name}: no line at the end of ${cell.dataset["columnId"] ?? "a cell"}`);
      if (band.part !== "open" && cell.dataset["pinned"] === "end" && shows(startX - inward) && !columnLineAt(startX)) faults.push(`${band.name}: no line before ${cell.dataset["columnId"]}`);
      const x = (rect.left + rect.right) / 2;
      if (shows(x) && !lineNear(band.bottom, height, origin.height, (y) => at(Math.floor((x - origin.left) * scale), y))) faults.push(`${band.name}: no line below ${cell.dataset["columnId"] ?? "a cell"}`);
      return faults;
    });
  });
}

/** Every place where a line is doubled, offset between rows, cut short, missing, or drawn inside a cell. */
export function findLineFaults(grid: HTMLElement, image: LineImage): LineFault[] {
  const { width, height, scale, at } = image;
  const lineWidth = Math.max(1, Math.floor(scale + 0.001));
  const faults: LineFault[] = [];
  const bands = visibleBands(grid, image);
  if (bands.length === 0) return ["no row in view"];
  faults.push(...findMissingLines(bands, image, lineWidth));
  // At a fractional scale, Firefox and WebKit round the edge of a band and the lines in it apart by one device pixel.
  const slack = server.browser === "chromium" || Number.isInteger(scale) ? 0 : 1;
  const describeRun = (run: Run) => `${run.start}-${run.end}`;

  const checkRuns = (where: string, runs: Run[], length: number, drawnTwice: (i: number) => boolean) =>
    runs.forEach((run) => {
      const atEdge = run.start <= 1 || run.end >= length - 1;
      if (run.kinds.has(FRAME) && !atEdge) faults.push(`${where}: a grid line touches the frame at ${describeRun(run)}`);
      else if (run.end - run.start !== lineWidth) faults.push(`${where}: a line ${run.end - run.start} px wide at ${describeRun(run)}, not ${lineWidth}`);
      else if (drawnTwice(run.start)) faults.push(`${where}: the line at ${describeRun(run)} is drawn twice`);
    });

  const columnLinesOf = (band: Band) => runsOf(width, (x) => at(x, Math.floor((band.top + band.bottom) / 2)));
  const allColumnLines = new Map<number, string>();
  const linesByBand = bands.map((band) => {
    const runs = columnLinesOf(band);
    checkRuns(band.name, runs, width, (x) => image.drawnTwice(x, Math.floor((band.top + band.bottom) / 2)));
    runs.forEach((run) => allColumnLines.has(run.start) || allColumnLines.set(run.start, band.name));
    return runs;
  });
  bands.forEach((band, i) => {
    const runs = linesByBand[i]!;
    if (band.part === "row") for (const [start, source] of allColumnLines) if (!runs.some((run) => run.start === start)) faults.push(`${band.name}: no column line at ${start}, but ${source} has one`);
    for (const run of runs) for (let y = band.top + slack; y < band.bottom - slack; y++) if (at(run.start, y) === NONE) { faults.push(`${band.name}: the column line at ${run.start} has a gap at y ${y}`); break; }
    const onLine = (x: number) => runs.some((run) => x >= run.start && x < run.end);
    for (let x = 0; x < width; x++) {
      if (onLine(x)) continue;
      let y = band.top + slack;
      while (y < band.bottom - slack && at(x, y) !== COLUMN_LINE) y++;
      if (y < band.bottom - slack) { faults.push(`${band.name}: a piece of a column line inside a cell at ${x},${y}`); break; }
    }
  });

  const starts = [...allColumnLines.keys()].sort((a, b) => a - b);
  const allRowLines = new Map<number, number>();
  const samples = starts.slice(1).flatMap((end, i) => (end - starts[i]! > 4 * lineWidth ? [Math.floor((starts[i]! + end) / 2)] : []));
  const rowLines = samples.map((x) => {
    const runs = runsOf(height, (y) => at(x, y));
    checkRuns(`column at x ${x}`, runs, height, (y) => image.drawnTwice(x, y));
    runs.forEach((run) => allRowLines.has(run.start) || allRowLines.set(run.start, x));
    return runs;
  });
  const headerBottom = Math.max(0, ...[...grid.querySelectorAll("[role='columnheader']")].map((cell) => Math.round((cell.getBoundingClientRect().bottom - image.origin.top) * scale)));
  // the row lines of the data rows end at the last column; the one of a pinned row runs on through the `renderHeaderEnd` track
  const cellsEnd = Math.max(0, ...bands.filter((band) => band.part === "row" && !band.name.startsWith("pinned")).flatMap((band) => runsOf(width, (x) => at(x, band.bottom - 1)).filter((run) => run.kinds.has(ROW_LINE)).map((run) => run.end)));
  samples.forEach((x, i) => {
    if (x > cellsEnd) return;
    for (const [start, source] of allRowLines) if (start >= headerBottom - lineWidth && !rowLines[i]!.some((run) => run.start === start)) faults.push(`column at x ${x}: no row line at ${start}, but x ${source} has one`);
  });
  return [...new Set(faults)];
}
