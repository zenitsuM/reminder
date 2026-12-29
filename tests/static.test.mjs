// Static checks that catch the bugs most likely to break the deployed site:
// missing element IDs, inline event handlers (blocked by CSP), missing shell files, and banned characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.git', 'tests'].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const html = readFileSync(join(root, 'index.html'), 'utf8');
const htmlIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const jsFiles = walk(join(root, 'js')).filter((f) => f.endsWith('.js'));

test('every element ID the JavaScript looks up exists in index.html', () => {
  const missing = [];
  for (const file of jsFiles) {
    const source = readFileSync(file, 'utf8');
    const patterns = [
      /\$\(\s*'#([\w-]+)'/g,
      /getElementById\(\s*'([\w-]+)'/g,
      /querySelector\(\s*'#([\w-]+)'/g,
    ];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        if (!htmlIds.has(match[1])) missing.push(`${relative(root, file)} -> #${match[1]}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('index.html has no inline event handlers or inline scripts (required by the CSP)', () => {
  assert.doesNotMatch(html, /\son[a-z]+="/i);
  assert.doesNotMatch(html, /<script(?![^>]*src=)/i);
});

test('the service worker shell lists only files that exist', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const shell = [...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  const missing = shell.filter((path) => !existsSync(join(root, path)));
  assert.deepEqual(missing, []);
});

test('every same-origin script and stylesheet referenced by the HTML exists', () => {
  const refs = [...html.matchAll(/(?:src|href)="((?!https?:|#|mailto:)[^"]+)"/g)].map((m) => m[1]);
  const missing = refs.filter((path) => !existsSync(join(root, path)));
  assert.deepEqual(missing, []);
});

test('no em dashes or en dashes appear in authored project files', () => {
  const offenders = [];
  for (const file of walk(root).filter((f) => /\.(js|html|css|md|json|toml|sql|mjs|webmanifest|svg)$/.test(f))) {
    if (file.endsWith('package.json') || file.endsWith('package-lock.json')) continue;
    const text = readFileSync(file, 'utf8');
    if (/[\u2013\u2014]/.test(text)) offenders.push(relative(root, file));
  }
  assert.deepEqual(offenders, []);
});

test('no secret or service-role keys are present in the frontend', () => {
  const all = walk(root).filter((f) => /\.(js|html|mjs)$/.test(f));
  for (const file of all) {
    const text = readFileSync(file, 'utf8');
    // Real secret keys look like sb_secret_ followed by key characters. Comments that mention the prefix are fine.
    assert.doesNotMatch(text, /sb_secret_[A-Za-z0-9]{8,}/, `secret key found in ${file}`);
    // A service_role JWT carries "role":"service_role" in its payload.
    assert.doesNotMatch(text, /"role"\s*:\s*"service_role"/, `service_role token found in ${file}`);
  }
});
