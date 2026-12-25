// Fails when a **Breaking:** entry of release 2.0 to 2.4 names no row of that release's breaking changes page, or a row names no entry.
// An entry carries its row id as `<!-- row: id -->`; the page row carries `<span id="id" />`. CHANGELOG-2.0.md holds no Breaking entry.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pagePath = (slug) => `content/docs/(evaluate)/support-upgrades/${slug}.mdx`;
const RELEASES = [
  { name: "2.0", pages: ["breaking-changes-2-0", "breaking-changes-2-0-addons"].map(pagePath), section: /^## 2\.0\.\d+\b/ },
  { name: "2.1", pages: [pagePath("breaking-changes-2-1")], section: /^## 2\.1\.\d+\b/ },
  { name: "2.2", pages: ["breaking-changes-2-2", "breaking-changes-2-2-data", "breaking-changes-2-2-api", "breaking-changes-2-2-text", "breaking-changes-2-2-addons"].map(pagePath), section: /^## 2\.2\.\d+\b/ },
  { name: "2.3", pages: [pagePath("breaking-changes-2-3")], section: /^## 2\.3\.\d+\b/ },
  { name: "2.4", pages: [pagePath("breaking-changes-2-4")], section: /^## (?:Unreleased|2\.4\.\d+)\b/ },
];

/** The `**Breaking` entries of the changelog sections that match `section`: `{ line, id }`, `id` null without a row comment. */
function breakingEntries(changelog, section) {
  const entries = [];
  let inRelease = false;
  let entry = null;
  changelog.split(/\r?\n/).forEach((text, i) => {
    if (text.startsWith("## ")) {
      inRelease = section.test(text);
      entry = null;
      return;
    }
    if (!inRelease) return;
    if (/^\S/.test(text)) entry = null;
    if (/^- \*\*breaking\b/i.test(text)) entries.push((entry = { line: i + 1, id: null }));
    else if (/\*\*breaking\b/i.test(text)) entries.push({ line: i + 1, id: null, inline: true });
    const id = /<!-- row: ([a-z0-9-]+) -->/.exec(text)?.[1];
    if (entry && id) entry.id ??= id;
  });
  return entries;
}

/** Problems for one release: its changelog entries against its breaking changes page. */
function releaseProblems(changelog, section, page, release) {
  const problems = [];
  const where = `a ${release} breaking changes page`;
  const rowIds = [...page.matchAll(/^\|\s*<span id="([^"]+)" \/>/gm)].map((m) => m[1]);
  const rows = new Set(rowIds);
  for (const id of new Set(rowIds.filter((id, i) => rowIds.indexOf(id) !== i))) problems.push(`${where}: row "${id}" appears more than once; keep one row per id`);
  const named = new Map();
  for (const { line, id, inline } of breakingEntries(changelog, section)) {
    if (inline) problems.push(`CHANGELOG.md line ${line}: a **Breaking** marker inside an entry; give it its own top-level entry`);
    else if (!id) problems.push(`CHANGELOG.md line ${line}: a Breaking entry with no <!-- row: id --> comment; add one and a row on ${where}`);
    else if (named.has(id)) problems.push(`CHANGELOG.md line ${line}: row id "${id}" is used twice (line ${named.get(id)})`);
    else {
      named.set(id, line);
      if (!rows.has(id)) problems.push(`CHANGELOG.md line ${line}: row id "${id}" has no <span id="${id}" /> row on ${where}`);
    }
  }
  for (const id of rows) if (!named.has(id)) problems.push(`${where}: row "${id}" names no ${release} Breaking entry of CHANGELOG.md; delete the row or add the entry`);
  return problems;
}

/** Problems for the two changelogs against the breaking changes pages of 2.0 (`page20`), 2.1 (`page21`), 2.2 (`page22`), 2.3 (`page23`), and 2.4 (`page24`). */
export function breakingRowProblems({ changelog, changelog20, page20 = "", page21 = "", page22 = "", page23 = "", page24 = "" }) {
  const pages = { "2.0": page20, "2.1": page21, "2.2": page22, "2.3": page23, "2.4": page24 };
  const problems = RELEASES.flatMap(({ name, section }) => releaseProblems(changelog, section, pages[name], name));
  changelog20.split(/\r?\n/).forEach((text, i) => {
    if (/\*\*breaking\b/i.test(text)) problems.push(`CHANGELOG-2.0.md line ${i + 1}: a Breaking change; move it to CHANGELOG.md under ## Unreleased with a row`);
  });
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (path) => readFileSync(join(root, path), "utf8");
  const [page20, page21, page22, page23, page24] = RELEASES.map(({ pages }) => pages.map(read).join("\n"));
  const problems = breakingRowProblems({ changelog: read("CHANGELOG.md"), changelog20: read("CHANGELOG-2.0.md"), page20, page21, page22, page23, page24 });
  if (problems.length) {
    console.error(`breaking rows: ${problems.length} problems\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log("breaking rows: every 2.0, 2.1, 2.2, 2.3, and 2.4 Breaking entry has a row");
}
