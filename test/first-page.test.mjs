import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import firstPage from '../electron/first-page.cjs';
const { needsFirstRunSetup } = firstPage;
const having = (...files) => path => files.some(file => path.replaceAll('\\', '/').endsWith(file));
const ask = (exists, packaged = true) => needsFirstRunSetup({ packaged, dataDir: packaged ? '/data' : null, exists });
test('the setup page opens by itself only on a fresh packaged install', () => {
  assert.equal(ask(having()), true);
  assert.equal(ask(having('/cloudflare/config.yml')), false, 'already connected, finish never pressed');
  assert.equal(ask(having('/setup-complete.json')), false);
  assert.equal(ask(having(), false), false, 'running from source');
});
test('the dashboard does not show a way to the ChatGPT setup page', () => {
  const html = readFileSync(new URL('../dashboard/index.html', import.meta.url), 'utf8');
  const links = html.match(/<a [^>]*setup\.html[^>]*>/g) ?? [];
  assert.ok(links.every(link => /\bd-none\b/.test(link)), links.join());
});
