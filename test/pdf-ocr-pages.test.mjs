import test from 'node:test';
import assert from 'node:assert/strict';
import { OcrPageReader, joinOcrPages } from '../dist/pdf-ocr-pages.js';
import { withTimeLeft } from '../dist/code-run.js';
import { OcrDispatcher } from '../dist/ocr.js';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const reading = (page, extra = {}) => ({ engine: 'vietocr', fallbackUsed: false, warnings: [], pages: [{ page, text: `trang ${page}`, engine: 'vietocr', confidence: 95 }], ...extra });
const about = (requested) => ({ path: 'a.pdf', language: 'vie', requestedEngine: 'auto', requested, seconds: 1 });

test('at the deadline the finished pages come back, and calling again collects the page that was running', async () => {
  const reader = new OcrPageReader();
  const started = [];
  const read = async (page) => { started.push(page); await sleep(page === 2 ? 250 : 5); return reading(page); };
  const first = await reader.read([1, 2, 3], 0.1, String, read);
  assert.deepEqual(first.results.map((r) => r.pages[0].page), [1]);
  assert.deepEqual(first.unfinished, [2, 3]);
  const joined = joinOcrPages(first, about(3));
  assert.equal(joined.complete, false);
  assert.deepEqual(joined.unfinishedPages, [2, 3]);
  assert.match(joined.warnings[0], /Chưa đọc xong.*1\/3.*trang 2, 3/);
  const second = await reader.read(first.unfinished, 2, String, read);
  assert.deepEqual(second.results.map((r) => r.pages[0].page), [2, 3]);
  assert.deepEqual(started, [1, 2, 3], 'page 2 is not read twice');
  assert.equal(joinOcrPages(second, about(2)).complete, true);
});

test('a page longer than every call is still delivered in the end', async () => {
  const reader = new OcrPageReader();
  let runs = 0;
  const read = async (page) => { runs += 1; await sleep(220); return reading(page); };
  let pages = [1], calls = 0;
  while (pages.length && calls < 20) { calls += 1; pages = (await reader.read(pages, 0.05, String, read)).unfinished; }
  assert.equal(pages.length, 0); assert.equal(runs, 1); assert.ok(calls > 1);
});

test('one failing page does not lose the others, and asking again retries it', async () => {
  const reader = new OcrPageReader();
  let broken = true;
  const read = async (page) => { if (page === 2 && broken) throw new Error('hỏng'); return reading(page); };
  const first = await reader.read([1, 2, 3], 2, String, read);
  assert.deepEqual(first.failed, [{ page: 2, error: 'hỏng' }]);
  const joined = joinOcrPages(first, about(3));
  assert.deepEqual(joined.pages.map((p) => p.page), [1, 3]);
  assert.equal(joined.complete, false); assert.equal(joined.unfinishedPages, undefined);
  broken = false;
  assert.equal((await reader.read([2], 2, String, read)).results.length, 1);
});

test('code_run gives OCR the time it has left, and leaves other calls alone', () => {
  assert.equal(withTimeLeft('pdf_document', { action: 'ocr' }, 60_000).max_seconds, 55);
  assert.equal(withTimeLeft('pdf_document', { action: 'ocr', max_seconds: 20 }, 60_000).max_seconds, 20);
  assert.equal(withTimeLeft('pdf_document', { action: 'ocr', max_seconds: 500 }, 30_000).max_seconds, 25);
  assert.equal(withTimeLeft('pdf_document', { action: 'ocr' }, 1_000).max_seconds, 1);
  const read = { action: 'read' };
  assert.equal(withTimeLeft('pdf_document', read, 60_000), read);
});

test('a PaddleOCR timeout is not repeated in a second process', async () => {
  const dispatcher = new OcrDispatcher('Z:/synthetic');
  dispatcher.paddleWorker = { request: async () => { throw new Error('PaddleOCR worker request timed out. The request is not replayed automatically.'); }, status: () => ({}), stop() {} };
  let oneShot = 0;
  dispatcher.runProcess = async () => { oneShot += 1; return {}; };
  await assert.rejects(dispatcher.paddleRequest({ action: 'ocr', items: [] }, 1000), /chưa xong/);
  assert.equal(oneShot, 0);
});
