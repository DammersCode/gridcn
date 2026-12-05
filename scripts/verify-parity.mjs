// Checks research/parity-matrix.json and keeps content/docs/(server)/data-modes/data-mode-support.mdx in sync with it.
// `--write` regenerates the docs page; the default run fails when the page is stale.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pageIndex } from "./docs-verify-lib.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const MATRIX_FILE = "research/parity-matrix.json";
const DOCS_ONLY_BASELINE_FILE = "research/parity-docs-only-baseline.json";
const PAGE_FILE = "content/docs/(server)/data-modes/data-mode-support.mdx";
const BLOCKS = "registry/default/blocks";
const OPTION_SOURCES = [
  { file: `${BLOCKS}/data-grid/store/sync-props-types.ts`, type: "DataGridSyncProps" },
  { file: `${BLOCKS}/data-grid/store/feature-props.ts`, type: "DataGridFeatureProps" },
  { file: `${BLOCKS}/data-grid/store/key-props.ts`, type: "DataGridKeyProps" },
  { file: `${BLOCKS}/data-grid-server/use-data-grid-server-rows.ts`, type: "UseDataGridServerRowsOptions" },
  { file: `${BLOCKS}/data-grid-server/scroll-blocks.ts`, type: "UseDataGridServerRowsScrollOptions" },
  { file: `${BLOCKS}/data-grid-pagination/use-data-grid-pagination.ts`, type: "UseDataGridPaginationClientOptions" },
  { file: `${BLOCKS}/data-grid-pagination/use-data-grid-pagination.ts`, type: "UseDataGridPaginationServerOptions" },
];
/** Evidence under this prefix counts for a mode only when the test file runs that mode. */
const PARITY_TESTS = "tests/parity/";
const STATUSES = ["supported", "gap", "n/a", "unverified"];
const UNVERIFIED = "Not verified.";
const isDocsPath = (path) => /.mdx?(#|$)/.test(path);

/** Top-level field names of the exported object type `name` declared in `source`. */
export function extractOptionNames(source, name) {
  const start = source.search(new RegExp(String.raw`export type ${name}(?:<[^>]*>)?\s*=\s*\{`));
  if (start === -1) throw new Error(`type ${name} not found`);
  const code = source.slice(start).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  let depth = 0;
  let body = "";
  for (let i = code.indexOf("{"); i < code.length; i++) {
    const ch = code[i];
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) break;
    if (depth === 1) body += ch;
  }
  return [...body.matchAll(/^ {2}(\w+)\??\s*:/gm)].map((m) => m[1]);
}

/**
 * Every problem in the matrix; an empty list means the guard passes.
 * `docsOnlyBaseline` lists `feature:mode` cells that may still cite only docs; `pageUrls` checks each row's `doc`.
 * @param {any} matrix
 * @param {{ optionNames: string[], root: string, docsOnlyBaseline?: string[], pageUrls?: Set<string> }} options
 */
export function checkParity(matrix, { optionNames, root: base, docsOnlyBaseline = [], pageUrls }) {
  const problems = [];
  const modeIds = new Set(matrix.modes.map((m) => m.id));
  const optionSet = new Set(optionNames);
  const covered = new Set();
  const seen = new Set();
  const baseline = new Set(docsOnlyBaseline);
  const docsOnlyCells = new Set();
  for (const mode of matrix.modes) {
    if (!mode.description) problems.push(`mode ${mode.id} has no description`);
  }
  for (const row of matrix.features) {
    const at = row.id;
    if (seen.has(at)) problems.push(`${at}: duplicate feature id`);
    seen.add(at);
    if (row.doc && pageUrls && !pageUrls.has(row.doc.split("#")[0])) problems.push(`${at}: doc ${row.doc} is not a docs page`);
    for (const option of row.options ?? []) {
      covered.add(option);
      if (!optionSet.has(option)) problems.push(`${at}: option ${option} is not a public option`);
    }
    for (const id of Object.keys(row.cells ?? {})) {
      if (!modeIds.has(id)) problems.push(`${at}: cell ${id} names no mode`);
    }
    for (const id of modeIds) {
      const cell = row.cells?.[id];
      if (!cell) {
        problems.push(`${at}: cell ${id} is empty`);
        continue;
      }
      if (!STATUSES.includes(cell.status)) {
        problems.push(`${at}: cell ${id} has unknown status ${cell.status}`);
      } else if (cell.status === "supported") {
        if (!cell.evidence?.length) problems.push(`${at}: supported cell ${id} has no evidence`);
        const pattern = matrix.modes.find((m) => m.id === id)?.evidencePattern;
        let mentioned = false;
        let missing = false;
        for (const path of cell.evidence ?? []) {
          const file = join(base, path.split("#")[0]);
          if (!existsSync(file)) {
            problems.push(`${at}: cell ${id} evidence path does not exist: ${path}`);
            missing = true;
            continue;
          }
          const text = readFileSync(file, "utf8");
          const runsMode = path.startsWith(PARITY_TESTS) && ((text.includes("ALL_MODES") && !text.includes("ALL_MODES.filter")) || text.includes(`mode ${id} `) || text.includes(`mountMode("${id}"`));
          if (path.startsWith(PARITY_TESTS) ? runsMode : !pattern || row.modeNeutral || new RegExp(pattern, "i").test(text)) mentioned = true;
        }
        if (cell.evidence?.length && cell.evidence.every(isDocsPath) && !row.modeNeutral) {
          docsOnlyCells.add(`${at}:${id}`);
          if (!baseline.has(`${at}:${id}`)) problems.push(`${at}: supported cell ${id} cites only docs; cite a test file`);
        }
        if (cell.evidence?.length && !mentioned && !missing) problems.push(`${at}: cell ${id} evidence ${cell.evidence[0]} does not mention the mode (${pattern})`);
      } else if (cell.status === "gap") {
        if (!cell.track) problems.push(`${at}: gap cell ${id} has no tracking id`);
        if (!cell.note) problems.push(`${at}: gap cell ${id} has no note`);
      } else if (cell.status === "n/a") {
        if (!cell.reason) problems.push(`${at}: n/a cell ${id} has no reason`);
      } else if (!cell.note) {
        problems.push(`${at}: unverified cell ${id} has no note`);
      }
    }
  }
  for (const entry of baseline) {
    if (!docsOnlyCells.has(entry)) problems.push(`docs-only baseline: ${entry} ${seen.has(entry.split(":")[0]) ? "cites a test file or is not supported" : "names no cell"}`);
  }
  for (const option of optionNames) {
    if (!covered.has(option)) problems.push(`public option ${option} appears in no matrix row`);
  }
  return problems;
}

const sentences = (text) => text.replace(/;\s+(\w)/g, (_, c) => `. ${c.toUpperCase()}`);
const jsxProse = (text) => text.split(/(`[^`]*`)/).map((part, i) => (i % 2 === 1 ? part : jsxText(sentences(part)))).join("");
const ORDER = ["supported", "gap", "n/a", "unverified"];
const jsxText = (text) => text.replace(/[{}<>&]/g, (c) => `{${JSON.stringify(c)}}`);
const cellNote = (cell) => (cell.status === "gap" ? cell.note : cell.status === "n/a" ? cell.reason : cell.status === "unverified" && cell.note !== UNVERIFIED ? cell.note : undefined);
const parityCell = (cell) => {
  const note = cellNote(cell);
  return `<ParityCell status="${cell.status}"${note ? ` note={${JSON.stringify(note.replaceAll("`", "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"))}}` : ""} />`;
};

/** The docs page generated from the matrix. */
export function renderParityPage(matrix) {
  const present = [...new Set(matrix.features.flatMap((r) => Object.values(r.cells).map((c) => c.status)))];
  const lines = [
    "---",
    "title: Data mode support",
    "description: Look up which grid features work in each data mode, and where a known gap remains.",
    "icon: Table",
    "type: reference",
    "---",
    "",
    "{/* Generated from research/parity-matrix.json by scripts/verify-parity.mjs. Do not edit. */}",
    "",
    "A grid feature can behave differently on a local array, on server pages and on scrolled server rows. The table below sets every feature against every data mode. A gap cell is a known gap, and the notes below the table describe it." + (present.includes("unverified") ? " A not verified cell has no test or docs file that covers the mode." : ""),
    "",
    "## Data modes",
    "",
    ...matrix.modes.map((m) => `- **${m.id}**: ${m.label}. ${m.description}`),
    "",
    "## Matrix",
    "",
    `<ParityLegend statuses={${JSON.stringify(ORDER.filter((status) => present.includes(status)))}} />`,
    "",
    '<div className="max-w-full overflow-x-auto">',
    "{/* lint-ok: generated matrix */}",
    '<table className="min-w-max overflow-visible">',
    "  <thead>",
    "    <tr>",
    '      <th scope="col" className="sticky left-0 z-10 w-32 min-w-32 max-w-32 whitespace-normal sm:w-52 sm:min-w-52 sm:max-w-52 bg-fd-muted">Feature</th>',
    ...matrix.modes.map((m) => `      <th scope="col" title={${JSON.stringify(m.label)}} aria-label={${JSON.stringify(`${m.label} (${m.id})`)}} className="text-center">${m.id}</th>`),
    "    </tr>",
    "  </thead>",
    "  <tbody>",
    ...matrix.features.flatMap((row) => [
      `    <tr id="parity-${row.id}">`,
      `      <th scope="row" className="sticky left-0 z-10 w-32 min-w-32 max-w-32 whitespace-normal sm:w-52 sm:min-w-52 sm:max-w-52 bg-fd-card text-left font-normal">${row.doc ? `<a href="${row.doc}">${jsxProse(row.feature)}</a>` : jsxProse(row.feature)}</th>`,
      ...matrix.modes.map((m) => `      <td className="text-center">${parityCell(row.cells[m.id])}</td>`),
      "    </tr>",
    ]),
    "  </tbody>",
    "</table>",
    "</div>",
    "",
    "## Notes",
    "",
  ];
  for (const row of matrix.features) {
    const grouped = new Map();
    for (const m of matrix.modes) {
      const cell = row.cells[m.id];
      const text = cell.status === "gap" ? `Gap (${cell.track}): ${cell.note}` : cell.status === "n/a" ? `n/a: ${cell.reason}` : cell.status === "unverified" && cell.note !== UNVERIFIED ? `Not verified: ${cell.note}` : null;
      if (text) grouped.set(text, [...(grouped.get(text) ?? []), m.id]);
    }
    const notes = [...grouped].map(([text, ids]) => `- **${ids.join(", ")}**: ${jsxProse(text)}`);
    if (row.note) notes.unshift(`- ${jsxProse(row.note)}`);
    if (notes.length === 0) continue;
    const body = notes.length === 1 ? [notes[0].replace(/^- /, "")] : notes;
    lines.push(`### ${jsxProse(row.feature)}`, "", ...body, "");
  }
  lines.push("## Related", "", "- [Server rows contract](/docs/contracts/server-rows-contract): the request and the answer", "- [Load rows while scrolling](/docs/scroll-mode/load-rows-while-scrolling): load rows as the user scrolls", "- [Load rows by page](/docs/server-pagination/load-rows-page): load rows by page", "");
  return lines.join("\n");
}

function main() {
  const matrix = JSON.parse(readFileSync(join(root, MATRIX_FILE), "utf8"));
  const optionNames = OPTION_SOURCES.flatMap(({ file, type }) => extractOptionNames(readFileSync(join(root, file), "utf8"), type));
  const docsOnlyBaseline = JSON.parse(readFileSync(join(root, DOCS_ONLY_BASELINE_FILE), "utf8"));
  const pageUrls = new Set(pageIndex(join(root, "content/docs")).keys());
  const problems = checkParity(matrix, { optionNames, root, docsOnlyBaseline, pageUrls });
  const pagePath = join(root, PAGE_FILE);
  const page = problems.length === 0 ? renderParityPage(matrix) : "";
  if (problems.length === 0 && process.argv.includes("--write")) {
    writeFileSync(pagePath, page);
  } else if (problems.length === 0 && (!existsSync(pagePath) || readFileSync(pagePath, "utf8").replace(/\r\n/g, "\n") !== page)) {
    problems.push(`${PAGE_FILE} is stale; run node scripts/verify-parity.mjs --write`);
  }
  if (problems.length > 0) {
    console.error(`Parity matrix problems:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  const counts = matrix.features.flatMap((r) => Object.values(r.cells)).reduce((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), { supported: 0, gap: 0, "n/a": 0, unverified: 0 });
  console.log(`parity matrix ok: ${JSON.stringify(counts)}`);
  if (counts.unverified > 0) console.log(`parity matrix: ${counts.unverified} unverified cell(s); a release needs none`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
