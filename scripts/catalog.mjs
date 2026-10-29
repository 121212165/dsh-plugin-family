#!/usr/bin/env node
/** Family catalog: one source of truth for the README plugin tables.
 *
 *  Sources: every sibling plugin's package.json `dsh.catalog` block.
 *  Snapshot: `catalog.json` (committed so CI can render without siblings).
 *  Output: README blocks between `<!-- catalog:*:start -->` markers.
 *
 *  Usage:
 *    node scripts/catalog.mjs --sync <siblingsDir>  # read package.json, rewrite catalog.json + README
 *    node scripts/catalog.mjs --write               # re-render README from catalog.json
 *    node scripts/catalog.mjs [--check]             # exit 1 when README drifted from catalog.json
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const README = join(ROOT, 'README.md');
const CATALOG = join(ROOT, 'catalog.json');

const BLOCKS = {
  lead: ['<!-- catalog:lead:start -->', '<!-- catalog:lead:end -->'],
  featured: ['<!-- catalog:featured:start -->', '<!-- catalog:featured:end -->'],
  list: ['<!-- catalog:list:start -->', '<!-- catalog:list:end -->'],
};

const shortName = (repo) => repo.replace(/^dsh-plugin-/, '');
const row = (p, label) =>
  `| [${label}](${p.url})${p.featured ? ' ⭐' : ''} | ${p.blurb} | ${p.entries} |`;

export function renderLead(catalog) {
  const count = catalog.plugins.filter((p) => p.listed !== false).length;
  return `DeepSeek Harness（dsh）插件家族总目录 —— **${count} 个插件，按工作流组织，全部零配置原则：选上就能用，不填表单、不学格式**。`;
}

export function renderFeatured(catalog) {
  const rows = catalog.plugins
    .filter((p) => p.featured && p.listed !== false)
    .sort((a, b) => (a.featuredOrder ?? 99) - (b.featuredOrder ?? 99))
    .map((p) => row({ ...p, blurb: p.featuredBlurb ?? p.blurb, entries: p.featuredEntries ?? p.entries, featured: false }, p.repo));
  return ['| 插件 | 一句话 | 入口 |', '|---|---|---|', ...rows].join('\n');
}

export function renderList(catalog) {
  const blocks = catalog.categories.map((category) => {
    const rows = catalog.plugins
      .filter((p) => p.listed !== false && p.category === category)
      .map((p) => row(p, shortName(p.repo)));
    return [`### ${category}`, '', '| 插件 | 一句话 | 入口 |', '|---|---|---|', ...rows].join('\n');
  });
  return blocks.join('\n\n');
}

function blockOf(text, key) {
  const [start, end] = BLOCKS[key];
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from === -1 || to === -1 || to < from) return undefined;
  return text.slice(from, to + end.length);
}

function replaceBlock(text, key, inner) {
  const current = blockOf(text, key);
  const next = `${BLOCKS[key][0]}\n${inner}\n${BLOCKS[key][1]}`;
  return current === undefined ? text : text.replace(current, () => next);
}

function ensureMarkers(text) {
  let out = text;
  if (blockOf(out, 'lead') === undefined) {
    out = out.replace(/^(DeepSeek Harness（dsh）插件家族总目录.*)$/m, () => `${BLOCKS.lead[0]}\n$1\n${BLOCKS.lead[1]}`);
  }
  if (blockOf(out, 'featured') === undefined) {
    const lines = out.split('\n');
    const heading = lines.findIndex((l) => l.startsWith('## ⭐'));
    const first = lines.findIndex((l, i) => i > heading && l.startsWith('|'));
    let last = first;
    while (last + 1 < lines.length && lines[last + 1].startsWith('|')) last++;
    lines.splice(last + 1, 0, BLOCKS.featured[1]);
    lines.splice(first, 0, BLOCKS.featured[0]);
    out = lines.join('\n');
  }
  if (blockOf(out, 'list') === undefined) {
    const lines = out.split('\n');
    const heading = lines.findIndex((l) => l.startsWith('## 全家族清单'));
    const next = lines.findIndex((l, i) => i > heading && l.startsWith('## '));
    let last = next - 1;
    while (lines[last] === '') last--;
    lines.splice(last + 1, 0, BLOCKS.list[1]);
    lines.splice(heading + 2, 0, BLOCKS.list[0]);
    out = lines.join('\n');
  }
  return out;
}

function render(catalog) {
  return {
    lead: renderLead(catalog),
    featured: renderFeatured(catalog),
    list: renderList(catalog),
  };
}

function readCatalog() {
  if (!existsSync(CATALOG)) throw new Error(`missing ${CATALOG}; run --sync <siblingsDir> first`);
  return JSON.parse(readFileSync(CATALOG, 'utf8'));
}

function writeReadme(catalog, { insertMarkers = false } = {}) {
  let readme = readFileSync(README, 'utf8');
  if (insertMarkers) readme = ensureMarkers(readme);
  for (const [key, inner] of Object.entries(render(catalog))) {
    readme = replaceBlock(readme, key, inner);
  }
  writeFileSync(README, readme);
}

function check(catalog) {
  const readme = readFileSync(README, 'utf8');
  const problems = [];
  for (const [key, inner] of Object.entries(render(catalog))) {
    const block = blockOf(readme, key);
    if (block === undefined) {
      problems.push(`${key}: missing markers ${BLOCKS[key].join(' … ')}`);
      continue;
    }
    const expected = `${BLOCKS[key][0]}\n${inner}\n${BLOCKS[key][1]}`;
    if (block !== expected) {
      const got = block.split('\n');
      const want = expected.split('\n');
      const at = got.findIndex((line, i) => line !== want[i]);
      problems.push(`${key}: drift at line ${at + 1}\n  README: ${got[at]}\n  catalog: ${want[at]}`);
    }
  }
  if (problems.length === 0) return true;
  console.error(`catalog drift: README does not match catalog.json\n${problems.join('\n')}`);
  console.error('\nfix: node scripts/catalog.mjs --write');
  return false;
}

function sync(siblingsDir) {
  const catalog = readCatalog();
  const known = new Set(catalog.plugins.map((p) => p.repo));
  const order = new Map(catalog.categories.map((c, i) => [c, i]));
  const discovered = [];
  for (const repo of readdirSync(siblingsDir).filter((d) => d.startsWith('dsh-plugin-')).sort()) {
    const manifest = join(siblingsDir, repo, 'package.json');
    if (!existsSync(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    const meta = pkg.dsh?.catalog;
    if (!meta) continue;
    if (!order.has(meta.category)) {
      throw new Error(`${repo}: unknown category "${meta.category}" (add it to catalog.json categories first)`);
    }
    if (!meta.blurb || !meta.entries) throw new Error(`${repo}: dsh.catalog needs blurb and entries`);
    if (meta.featured && (!meta.featuredBlurb || !meta.featuredOrder)) {
      throw new Error(`${repo}: featured plugins need featuredBlurb and featuredOrder`);
    }
    const url = (pkg.repository?.url ?? '').replace(/\.git$/, '');
    if (!url) throw new Error(`${repo}: package.json repository.url missing`);
    discovered.push({
      repo,
      url,
      category: meta.category,
      blurb: meta.blurb,
      entries: meta.entries,
      listed: meta.listed !== false,
      ...(meta.featured ? { featured: true, featuredOrder: meta.featuredOrder, featuredBlurb: meta.featuredBlurb, ...(meta.featuredEntries ? { featuredEntries: meta.featuredEntries } : {}) } : {}),
      ...(meta.note ? { note: meta.note } : {}),
    });
  }
  const duplicates = discovered.filter((p, i) => discovered.findIndex((q) => q.repo === p.repo) !== i);
  if (duplicates.length) throw new Error(`duplicate repos: ${duplicates.map((p) => p.repo).join(', ')}`);
  const added = discovered.filter((p) => !known.has(p.repo)).map((p) => p.repo);
  const removed = catalog.plugins.filter((p) => !discovered.some((d) => d.repo === p.repo)).map((p) => p.repo);
  discovered.sort((a, b) => {
    const byCategory = order.get(a.category) - order.get(b.category);
    if (byCategory !== 0) return byCategory;
    const ai = catalog.plugins.findIndex((p) => p.repo === a.repo);
    const bi = catalog.plugins.findIndex((p) => p.repo === b.repo);
    return (ai === -1 ? 1e9 : ai) - (bi === -1 ? 1e9 : bi);
  });
  const next = {
    comment: 'Generated by scripts/catalog.mjs --sync from dsh-plugin-*/package.json#dsh.catalog. Do not hand-edit.',
    categories: catalog.categories,
    plugins: discovered,
  };
  writeFileSync(CATALOG, `${JSON.stringify(next, null, 2)}\n`);
  writeReadme(next, { insertMarkers: true });
  console.log(`catalog: ${discovered.length} plugins (${discovered.filter((p) => p.listed !== false).length} listed)`);
  if (added.length) console.log(`added: ${added.join(', ')}`);
  if (removed.length) console.log(`removed: ${removed.join(', ')}`);
}

const args = process.argv.slice(2);
const syncAt = args.indexOf('--sync');
if (syncAt !== -1) {
  sync(args[syncAt + 1] ?? dirname(ROOT));
} else if (args.includes('--write')) {
  writeReadme(readCatalog());
  console.log('catalog: README rewritten from catalog.json');
} else {
  process.exit(check(readCatalog()) ? 0 : 1);
}
