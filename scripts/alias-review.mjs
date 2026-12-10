#!/usr/bin/env node
/**
 * One-off alias review (docs/entities-spec.md section 6.1).
 * Lists each alias that equals the name of an entity of another type, plus
 * Federal Reserve with Fed and European Union with EU, as a CSV file for the
 * owner to mark Combine, Remove or Keep in the "decision" column.
 *
 * Read only: it sends GET /api/entities and nothing else.
 * Usage: node scripts/alias-review.mjs <base-url>   (writes ./alias-review.csv)
 */

import { realpathSync, writeFileSync } from "fs";
import { fileURLToPath } from "url";

const OUT = "alias-review.csv";
const PAGE = 200;

// Each pair: the main name, and the other name (an alias of the main).
const FIXED_PAIRS = [
  ["Federal Reserve", "Fed"],
  ["European Union", "EU"],
];

// --- Must match normalizeName in src/lib/server/extract-v2.ts exactly
// (alias-review.test.ts checks this). Plain node cannot load that module. ---
const CORPORATE_SUFFIXES = new Set(["inc", "ltd", "llc", "corp", "plc", "ag", "gmbh"]);
const POSSESSIVE = /['’]s$/i;

export function normalizeName(raw) {
  const folded = raw
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(POSSESSIVE, "");
  if (!folded) return folded;

  const words = folded.split(" ");
  const lastWord = words[words.length - 1].replace(/\.$/, "");
  if (words.length > 1 && CORPORATE_SUFFIXES.has(lastWord)) {
    words.pop();
  }
  return words.join(" ");
}

function isEntity(value) {
  if (typeof value !== "object" || value === null) return false;
  if (!Number.isInteger(value.id) || typeof value.canonicalName !== "string") return false;
  if (typeof value.type !== "string" || typeof value.status !== "string") return false;
  return Array.isArray(value.aliases) && value.aliases.every((a) => typeof a === "string");
}

function parsePage(body) {
  if (typeof body !== "object" || body === null || !Number.isInteger(body.total)) {
    throw new Error("Unexpected /api/entities response: no total");
  }
  if (!Array.isArray(body.entities) || !body.entities.every(isEntity)) {
    throw new Error("Unexpected /api/entities response: bad entities");
  }
  return body;
}

/** Every entity, in name order, one page request at a time. */
export async function fetchEntities(base, fetchFn = fetch) {
  const byId = new Map();
  let offset = 0;
  let total = 1;
  while (offset < total) {
    const url = new URL("/api/entities", base);
    url.search = new URLSearchParams({ sort: "name", limit: String(PAGE), offset: String(offset) }).toString();
    const res = await fetchFn(url, { headers: { accept: "application/json" } });
    if (res.status !== 200) throw new Error(`GET ${url} returned ${res.status}`);
    const page = parsePage(await res.json());
    if (page.entities.length === 0 && offset < page.total) {
      throw new Error(`The page at offset ${offset} is empty, but the total is ${page.total}. Run the script again.`);
    }
    for (const entity of page.entities) byId.set(entity.id, entity);
    total = page.total;
    offset += PAGE;
  }
  return [...byId.values()];
}

function indexByName(entities) {
  const byName = new Map();
  for (const entity of entities) {
    const key = normalizeName(entity.canonicalName);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(entity);
  }
  return byName;
}

// One row per main, alias and member, so each direction of a pair that
// name each other gets its own row.
function addRow(rows, seen, main, alias, member) {
  const key = `${main.id}|${normalizeName(alias)}|${member.id}`;
  if (seen.has(key)) return;
  seen.add(key);
  rows.push({ main, alias, member });
}

/** The spec 6.1 rows: the fixed pairs first (every entity with each name,
 * whatever its type), then each alias that equals the name of an entity of
 * another type. */
export function reviewRows(entities) {
  const byName = indexByName(entities);
  const rows = [];
  const seen = new Set();
  const warnings = [];
  for (const [mainName, alias] of FIXED_PAIRS) {
    const mains = byName.get(normalizeName(mainName));
    const members = byName.get(normalizeName(alias));
    if (mains === undefined || members === undefined) {
      let missing = alias;
      if (mains === undefined) missing = mainName;
      warnings.push(`No entity named ${missing}. Skipped ${mainName} with ${alias}.`);
      continue;
    }
    for (const main of mains) {
      for (const member of members) {
        if (member.id !== main.id) addRow(rows, seen, main, alias, member);
      }
    }
  }
  for (const main of entities) {
    for (const alias of main.aliases) {
      for (const member of byName.get(normalizeName(alias)) ?? []) {
        if (member.id !== main.id && member.type !== main.type) addRow(rows, seen, main, alias, member);
      }
    }
  }
  return { rows, warnings };
}

// RFC 4180 quoting. A leading = + - @ gets a ' so a spreadsheet shows the
// name as text and does not run it as a formula.
function field(value) {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const COLUMNS = ["decision", "main_id", "main_name", "main_type", "main_status", "alias", "member_id", "member_name", "member_type", "member_status"];

export function toCsv(rows) {
  const lines = [COLUMNS.map(field).join(",")];
  for (const { main, alias, member } of rows) {
    const values = ["", main.id, main.canonicalName, main.type, main.status, alias, member.id, member.canonicalName, member.type, member.status];
    lines.push(values.map(field).join(","));
  }
  // The byte order mark makes Excel read the file as UTF-8 (São Paulo, König).
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function parseBase(arg) {
  const base = new URL(arg);
  if (base.protocol !== "https:" && base.protocol !== "http:") {
    throw new Error(`The base URL must start with https:// or http://, not ${base.protocol}`);
  }
  return base;
}

async function main(argv) {
  if (argv.length !== 1) {
    throw new Error("Usage: node scripts/alias-review.mjs <base-url>");
  }
  const entities = await fetchEntities(parseBase(argv[0]));
  const { rows, warnings } = reviewRows(entities);
  for (const warning of warnings) console.warn(warning);
  writeFileSync(OUT, toCsv(rows));
  console.log(`Wrote ${rows.length} rows from ${entities.length} entities to ${OUT}.`);
}

// Run main only when node runs this file, also through a symlink, not when a
// test imports it.
function isEntryPoint() {
  if (process.argv[1] === undefined) return false;
  return fileURLToPath(import.meta.url) === realpathSync(process.argv[1]);
}

if (isEntryPoint()) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
