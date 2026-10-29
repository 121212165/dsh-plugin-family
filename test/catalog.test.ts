import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(root, 'scripts', 'catalog.mjs');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8')) as {
  categories: string[];
  plugins: { repo: string; url: string; category: string; blurb: string; entries: string; listed?: boolean; featured?: boolean; featuredBlurb?: string; featuredOrder?: number }[];
};

test('README catalog blocks match catalog.json (scripts/catalog.mjs --check)', () => {
  execFileSync(process.execPath, [script, '--check'], { cwd: root, stdio: 'pipe' });
});

test('every catalog entry is renderable and uniquely named', () => {
  assert.equal(new Set(catalog.plugins.map((p) => p.repo)).size, catalog.plugins.length);
  for (const plugin of catalog.plugins) {
    assert.ok(catalog.categories.includes(plugin.category), `${plugin.repo}: unknown category ${plugin.category}`);
    assert.match(plugin.url, /^https:\/\/github\.com\/\d+\/dsh-plugin-/, `${plugin.repo}: repository url`);
    assert.ok(plugin.blurb && plugin.entries, `${plugin.repo}: blurb/entries`);
    if (plugin.featured) assert.ok(plugin.featuredBlurb && plugin.featuredOrder, `${plugin.repo}: featured needs blurb + order`);
  }
});

test('lead count matches listed plugins', () => {
  const listed = catalog.plugins.filter((p) => p.listed !== false).length;
  const lead = readme.slice(readme.indexOf('<!-- catalog:lead:start -->'), readme.indexOf('<!-- catalog:lead:end -->'));
  assert.match(lead, new RegExp(`\\*\\*${listed} 个插件`), `expected ${listed} plugins in lead`);
});
