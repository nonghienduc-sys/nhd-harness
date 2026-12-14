import test from 'node:test';
import assert from 'node:assert/strict';
import { OcrDispatcher, chooseOcrEngine, flagLostMarks } from '../dist/ocr.js';
import { reconcileLine, vietnameseMarksLost } from '../dist/ocr-vietnamese.js';

const STRIPPED = 'Xưng ni tht Ánh Dương nhn đóng t bp, t qun áo, giưng ng theo';
const FULL = 'Xưởng nội thất Ánh Dương nhận đóng tủ bếp, tủ quần áo, giường ngủ theo';
const image = (page = 1) => ({ page, mimeType: 'image/png', data: Buffer.from(`page ${page}`).toString('base64'), width: 1, height: 1 });
const POLY = [[0, 0], [9, 0], [9, 3], [0, 3]];

function dispatcherWith({ paddle, viet, vietAvailable = true }) {
  const dispatcher = new OcrDispatcher('Z:/synthetic');
  const calls = { paddle: [], viet: [] };
  dispatcher.paddleStatus = async () => ({ available: true });
  dispatcher.vietStatus = () => ({ available: vietAvailable, model: 'm', signature: 's', missing: [] });
  dispatcher.paddleRequest = async (payload) => {
    calls.paddle.push(payload);
    return { pages: payload.items.map(({ page }) => ({ page, text: paddle.join('\n'), confidence: 98, lines: paddle.map((text) => ({ text, confidence: 98, box: [0, 0, 9, 3], ...(payload.polygons ? { poly: POLY } : {}) })) })) };
  };
  dispatcher.vietRequest = async (payload) => {
    calls.viet.push(payload);
    if (viet instanceof Error) throw viet;
    return { model: 'm', pages: payload.items.map(({ page }) => ({ page, lines: viet.map((text) => ({ text, confidence: 93 })) })) };
  };
  const run = (extra = {}) => dispatcher.runPdf({ path: 'a.pdf', pages: [1], language: 'vie+eng', tesseractAvailable: false, render: async () => ({ images: [image()] }), runTesseract: async () => { throw new Error('no tesseract'); }, ...extra });
  return { dispatcher, calls, run };
}

test('auto picks VietOCR for Vietnamese only, and VietOCR needs PaddleOCR', () => {
  const all = { paddleocr: true, tesseract: true, vietocr: true };
  assert.equal(chooseOcrEngine('auto', all, 'vie+eng'), 'vietocr');
  assert.equal(chooseOcrEngine('auto', all, 'eng'), 'paddleocr');
  assert.equal(chooseOcrEngine('paddleocr', all, 'vie'), 'paddleocr');
  assert.equal(chooseOcrEngine('auto', { ...all, paddleocr: false }, 'vie'), 'tesseract');
  assert.throws(() => chooseOcrEngine('vietocr', { ...all, vietocr: false }), /VietOCR/);
  assert.throws(() => chooseOcrEngine('vietocr', { ...all, paddleocr: false }), /needs PaddleOCR/);
});

test('lost Vietnamese letters are noticed; good Vietnamese, English and codes are not', () => {
  for (const bad of [STRIPPED, 'yêu cu. Đa chi: Cm 13, KCN Cu Xây, Ô Diên, Hà Ni. Bo hành dài', 'xuong noi that nhan dong tu bep giuong tu quan ao theo yeu cau cua khach']) assert.equal(vietnameseMarksLost(bad).lost, true, bad);
  for (const good of [FULL, FULL.normalize('NFD'), 'The oak table seats eight people comfortably and delivery takes fourteen days after payment.', 'KT: 3.200 x 800 x 350 mm, 45 kg, SĐT 0900', 'Crème brûlée, café, pâté, garçon, señor, à la carte, déjà vu, fête', 'Kính gửi quý khách hàng,', '']) assert.equal(vietnameseMarksLost(good).lost, false, good);
});

test('a page without its marks is capped at 40 confidence with co_the_mat_dau', () => {
  const page = (text) => ({ language: 'vie+eng', engine: 'paddleocr', requestedEngine: 'auto', fallbackUsed: false, warnings: [], pages: [{ page: 3, text, confidence: 98.8, engine: 'paddleocr' }] });
  const bad = flagLostMarks(page(STRIPPED));
  assert.equal(bad.pages[0].confidence, 40);
  assert.match(bad.warnings[0], /^co_the_mat_dau: trang 3 /);
  assert.equal(flagLostMarks(page(FULL)).pages[0].confidence, 98.8);
  assert.deepEqual(flagLostMarks({ ...page(STRIPPED), language: 'eng' }).warnings, []);
});

test('two readings of a line: invented words go, lost punctuation and words return', () => {
  const line = (viet, paddle, confidence = 98) => reconcileLine(viet, paddle, confidence);
  assert.equal(line(FULL, STRIPPED).text, FULL);
  assert.equal(line('HỢP ĐỒNG THI CÔNG THỊ NỘI THẤT', 'HOP ĐÔNG THI CÔNG NÔI THÅT').text, 'HỢP ĐỒNG THI CÔNG NỘI THẤT');
  assert.equal(line('Bên Bảo hành sản phẩm trong 24 tháng 1 kể từ', 'Bên B bo hành sn phm trong 24 tháng k t').text, 'Bên B bảo hành sản phẩm trong 24 tháng kể từ');
  assert.equal(line('hạn, giao hàng đúng hẹn', 'hn, giao hàng đúng hn.').text, 'hạn, giao hàng đúng hẹn.');
  assert.equal(line('chủ nhà đồng ý nhận', 'ch nhà đồng  nhn').text, 'chủ nhà đồng ý nhận');
  assert.equal(line('Deliverytakes 14 days', 'Delivery takes 14 days').text, 'Delivery takes 14 days');
  assert.equal(line('Deliverytakes 14 days', 'Delivery takes 14 days').numbersDiffer, false);
});

test('different digits are flagged, and a line the engines do not share is left to VietOCR', () => {
  const price = reconcileLine('giá trị 45.150.000 đồng', 'giá tr 45.750.000 đồng', 98);
  assert.equal(price.numbersDiffer, true);
  assert.equal(price.text, 'giá trị 45.750.000 đồng');
  const apart = reconcileLine('Nghỉ lễ', 'xkcd wqz 99', 98);
  assert.ok(apart.agreement < 0.75);
  assert.equal(apart.text, 'Nghỉ lễ');
  assert.equal(reconcileLine('', 'abc', 98).text, 'abc');
});

test('VietOCR reads the lines PaddleOCR found; polygons stay internal and pages are cached', async () => {
  const { calls, run } = dispatcherWith({ paddle: [STRIPPED], viet: [FULL] });
  const result = await run();
  assert.equal(result.engine, 'vietocr');
  assert.equal(result.pages[0].text, FULL);
  assert.equal(result.pages[0].engine, 'vietocr');
  assert.equal('poly' in result.pages[0].lines[0], false);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(calls.viet[0].items[0].polygons, [POLY]);
  await run();
  assert.equal(calls.viet.length, 1);
  const paddleOnly = await run({ requestedEngine: 'paddleocr' });
  assert.equal(calls.viet.length, 1);
  assert.equal(calls.paddle.at(-1).polygons, undefined);
  assert.match(paddleOnly.warnings[0], /co_the_mat_dau/);
});

test('digit mismatch reaches warnings and lowers the line confidence', async () => {
  const { run } = dispatcherWith({ paddle: ['giá tr 45.750.000 đồng'], viet: ['giá trị 45.150.000 đồng'] });
  const result = await run();
  assert.match(result.warnings[0], /^kiem_lai_so: .*trang 1 dòng 1/);
  assert.equal(result.pages[0].lines[0].confidence, 50);
});

test('VietOCR failure keeps PaddleOCR text with warnings in auto, is not cached, and throws when asked for by name', async () => {
  const { calls, run } = dispatcherWith({ paddle: [STRIPPED], viet: new Error('synthetic viet failure') });
  const result = await run();
  assert.equal(result.engine, 'paddleocr');
  assert.equal(result.fallbackUsed, true);
  assert.match(result.warnings.join('\n'), /VietOCR failed.*synthetic viet failure[\s\S]*co_the_mat_dau/);
  assert.equal(result.pages[0].confidence, 40);
  await run();
  assert.equal(calls.viet.length, 2);
  await assert.rejects(run({ requestedEngine: 'vietocr' }), /synthetic viet failure/);
});

test('idle workers stop, but never during a request', async () => {
  const dispatcher = new OcrDispatcher('Z:/synthetic');
  dispatcher.idleMs = 30;
  let stops = 0;
  dispatcher.paddleWorker = { request: async () => { await new Promise((r) => setTimeout(r, 120)); return { ok: true }; }, stop: () => { stops += 1; }, status: () => ({ pending: 0 }) };
  const slow = dispatcher.paddleRequest({ action: 'ocr' }, 1000);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(stops, 0);
  await slow;
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(stops, 1);
  assert.equal(dispatcher.status().idleReleases, 1);
  dispatcher.dispose();
});

test('the one-shot answer is read from the last stdout line', async () => {
  const dispatcher = new OcrDispatcher('Z:/synthetic');
  const result = await dispatcher.runProcess(process.execPath, ['-e', 'console.log("native note");console.log(JSON.stringify({ok:1}))'], {}, 10_000);
  assert.deepEqual(result, { ok: 1 });
});
