#!/usr/bin/env node
// Dependency-free content checks for the docs repo. Run from anywhere:
//   node scripts/validate.mjs
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = path.join(root, "docs");
const errors = [];
const warnings = [];

async function walk(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function parseFrontmatter(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return null;
  }
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) {
    return null;
  }
  const data = {};
  for (const line of normalized.slice(4, end).split("\n")) {
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (match) {
      data[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return data;
}

const allFiles = await fs.readdir(docsDir).then(
  () => walk(docsDir),
  () => {
    errors.push("docs/ is missing");
    return [];
  },
);
const markdown = allFiles.filter((file) => file.toLowerCase().endsWith(".md"));
if (markdown.length === 0) {
  errors.push("docs/ contains no .md files");
}

const slugs = new Map();
for (const file of markdown) {
  const relative = path.relative(root, file).split(path.sep).join("/");
  const source = await fs.readFile(file, "utf8");
  const data = parseFrontmatter(source);
  if (data === null) {
    errors.push(`${relative}: missing YAML frontmatter`);
  } else {
    if (!data.title) {
      errors.push(`${relative}: frontmatter has no title`);
    }
    if (data.order !== undefined && !/^\d+$/.test(data.order)) {
      errors.push(`${relative}: order must be a non-negative integer`);
    }
    if (data.draft !== undefined && !/^(true|false)$/i.test(data.draft)) {
      errors.push(`${relative}: draft must be true or false`);
    }
  }

  const body = data === null ? source : source.slice(source.indexOf("\n---", 4) + 4);
  if (/^#\s+/m.test(body)) {
    warnings.push(
      `${relative}: body has an H1 heading; the site renders the title itself`,
    );
  }

  const slug = relative
    .replace(/^docs\//, "")
    .replace(/\.md$/i, "")
    .replace(/(^|\/)(index|readme)$/i, "");
  if (slugs.has(slug)) {
    errors.push(
      `${relative}: duplicate page path "${slug || "/"}" (also ${slugs.get(slug)})`,
    );
  } else {
    slugs.set(slug, relative);
  }

  const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const match of source.matchAll(linkPattern)) {
    const href = match[1];
    if (/^(https?:|mailto:|#)/i.test(href)) {
      continue;
    }
    const target = href.split(/[?#]/)[0];
    if (!target) {
      continue;
    }
    let resolved;
    if (target.startsWith("/assets/")) {
      resolved = path.join(root, "docs", target.slice(1));
    } else if (target.startsWith("/")) {
      // Site path such as /docs/getting-started or /pricing.
      continue;
    } else {
      resolved = path.resolve(path.dirname(file), target);
    }
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile()) {
        errors.push(`${relative}: link target is not a file: ${href}`);
      }
    } catch {
      errors.push(`${relative}: broken link: ${href}`);
    }
  }
}

try {
  const meta = JSON.parse(await fs.readFile(path.join(root, "docs.json"), "utf8"));
  if (typeof meta.title !== "string" || meta.title.trim() === "") {
    errors.push("docs.json: title must be a non-empty string");
  }
} catch (error) {
  errors.push(`docs.json: ${error.message}`);
}

for (const warning of warnings) {
  console.warn(`warning: ${warning}`);
}
if (errors.length > 0) {
  console.error(`\n${errors.length} problem(s) found:`);
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}
console.log(`Validated ${markdown.length} docs pages.`);
