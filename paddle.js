// Medicine Check's reader: PaddleOCR (PP-OCRv4 mobile) running on the phone with ONNX Runtime Web. Nothing is uploaded: the reader and its
// two models are downloaded once (about 25 MB, then cached) and the photo is read in this page.
// Why not Tesseract: it was made for flat printed pages. Strips are white text on blue, ink on embossed foil, crinkled, and half the writing
// runs sideways. PaddleOCR first finds every piece of text (any angle, colour, background), then reads each piece on its own.
// 1. detection: a probability map of "text here"; pieces = connected blobs of it, grown a little (PaddleOCR's unclip)
// 2. recognition: each piece cropped from the photo, tall pieces turned (sideways text, both ways, keep the surer reading), read at 48 px high
// 3. text: pieces sorted into lines, top to bottom, for parse.js
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODELS = 'https://cdn.jsdelivr.net/npm/paddle-ocr-onnx-models@0.2.0/models/';   // PP-OCRv4 detection + the English PP-OCRv4 recogniser (keeps spaces)
export const OPT = { recNorm: true };
let ready = null;

function loadScript(src) {
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load the reader. Check your internet for the first scan.')); document.head.append(s); });
}
async function fetchBytes(url, onPart) {   // with progress, so the first (big) download doesn't look stuck
  const res = await fetch(url); if (!res.ok) throw new Error('Could not load the reader. Check your internet for the first scan.');
  const total = +res.headers.get('content-length') || 0, reader = res.body?.getReader();
  if (!reader || !total) return new Uint8Array(await res.arrayBuffer());
  const parts = []; let got = 0;   // the size header can be the compressed size: collect the pieces, then join them
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onPart?.(Math.min(1, got / total)); }
  const out = new Uint8Array(got); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export function load(progress) {
  if (!ready) ready = (async () => {
    if (!window.ort) await loadScript(ORT + 'ort.wasm.min.js');
    const ort = window.ort; ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = 1;
    let a = 0, b = 0; const say = () => progress?.('Getting the reader ready (first time only)', (a * 4.7 + b * 7.7) / 12.4);
    const [det, rec, keys] = await Promise.all([
      fetchBytes(MODELS + 'ch_PP-OCRv4_det_infer.onnx', p => { a = p; say(); }),
      fetchBytes(MODELS + 'en_PP-OCRv4_rec.onnx', p => { b = p; say(); }),
      fetch(new URL('./en_dict.txt', import.meta.url)).then(r => r.text()),
    ]);
    const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const lines = keys.replace(/\r/g, '').split('\n'); if (lines[lines.length - 1] === '') lines.pop();
    return { ort, det: await ort.InferenceSession.create(det, opt), rec: await ort.InferenceSession.create(rec, opt), dict: [...lines, ' '] };
  })().catch(e => { ready = null; throw e; });
  return ready;
}

// canvas -> [1, 3, h, w] float tensor, channels B, G, R, values 0..1 (as the reference browser port feeds these models)
function tensor(ort, canvas, norm = false) {   // norm: PaddleOCR's recogniser input, (x / 255 - 0.5) / 0.5
  const w = canvas.width, h = canvas.height, px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, n = w * h, f = new Float32Array(3 * n);
  const v = norm ? (x => x / 127.5 - 1) : (x => x / 255);
  for (let j = 0, i = 0; j < n; j++, i += 4) { f[j] = v(px[i + 2]); f[n + j] = v(px[i + 1]); f[2 * n + j] = v(px[i]); }
  return new ort.Tensor('float32', f, [1, 3, h, w]);
}
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

// 1. where the text is: blobs of the probability map, each as a rotated rectangle along its own slant (crinkled strips are never level)
async function detect(m, src, maxSide = 1280) {   // camera crops are smaller than this already; a picked full photo keeps enough detail for small print
  const k = Math.min(1, maxSide / Math.max(src.width, src.height)), W = Math.max(32, Math.ceil(src.width * k / 32) * 32), H = Math.max(32, Math.ceil(src.height * k / 32) * 32);
  const c = canvasOf(W, H); c.getContext('2d').drawImage(src, 0, 0, W, H);
  const out = await m.det.run({ [m.det.inputNames[0]]: tensor(m.ort, c) }), map = out[m.det.outputNames[0]].data;
  const on = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) on[i] = map[i] > 0.3 ? 1 : 0;
  const seen = new Uint8Array(W * H), boxes = [], stack = [], sx = src.width / W, sy = src.height / H;
  for (let s0 = 0; s0 < W * H; s0++) {
    if (!on[s0] || seen[s0]) continue;
    const pts = []; let sum = 0; stack.push(s0); seen[s0] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % W; pts.push(p); sum += map[p];
      for (const q of [p - 1, p + 1, p - W, p + W]) if (q >= 0 && q < W * H && on[q] && !seen[q] && Math.abs((q % W) - x) <= 1) { seen[q] = 1; stack.push(q); }
    }
    if (pts.length < 9 || sum / pts.length < 0.5) continue;                         // specks, and blobs the model isn't sure about
    // the blob's slant from its spread (principal axis), then its length and thickness along that slant
    let mx = 0, my = 0; for (const p of pts) { mx += (p % W) * sx; my += ((p / W) | 0) * sy; } mx /= pts.length; my /= pts.length;
    let cxx = 0, cyy = 0, cxy = 0; for (const p of pts) { const dx = (p % W) * sx - mx, dy = ((p / W) | 0) * sy - my; cxx += dx * dx; cyy += dy * dy; cxy += dx * dy; }
    const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy), co = Math.cos(th), si = Math.sin(th);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) { const dx = (p % W) * sx - mx, dy = ((p / W) | 0) * sy - my, u = dx * co + dy * si, v = -dx * si + dy * co; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
    const lu = u1 - u0 + sx, lv = v1 - v0 + sy; if (Math.min(lu / sx, lv / sy) < 3) continue;
    const d = 1.5 * lu * lv / (2 * (lu + lv)), cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;   // PaddleOCR's unclip: grow by area x 1.5 / perimeter
    const cx = mx + cu * co - cv * si, cy = my + cu * si + cv * co, w = lu + 2 * d, h = lv + 2 * d;
    boxes.push({ cx, cy, w, h, th, upright: Math.abs(th) > Math.PI / 4, x: cx - w / 2, y: cy - h / 2 });
  }
  return boxes;
}

// 2. what each piece says: cut out along its slant, straightened, 48 px high (flip: read it turned half a turn, for upside-down sideways text)
async function readPiece(m, src, b, flip) {
  const H = 48, Wd = Math.min(1600, Math.max(16, Math.round(b.w * H / b.h))), s = H / b.h;
  const c = canvasOf(Wd, H), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, Wd, H);
  g.translate(Wd / 2, H / 2); g.scale(s, s); g.rotate(-b.th + (flip ? Math.PI : 0)); g.drawImage(src, -b.cx, -b.cy);
  const out = await m.rec.run({ [m.rec.inputNames[0]]: tensor(m.ort, c, OPT.recNorm) }), t = out[m.rec.outputNames[0]], [, T, C] = t.dims, d = t.data;
  let text = '', conf = 0, n = 0, prev = -1;
  for (let i = 0; i < T; i++) {   // CTC: best symbol per step, drop blanks (0) and repeats
    let best = 0, bv = -Infinity; for (let j = 0; j < C; j++) { const v = d[i * C + j]; if (v > bv) { bv = v; best = j; } }
    if (best !== 0 && best !== prev) { text += m.dict[best - 1] ?? ''; conf += bv; n++; }
    prev = best;
  }
  return { text: text.trim(), conf: n ? conf / n : 0 };
}

// the photo (a canvas) -> text, one line per row of pieces. progress(label, 0..1)
export async function readCanvas(src, progress) {
  const m = await load(progress);
  progress?.('Finding the writing', 0);
  const boxes = await detect(m, src), pieces = [];
  for (let i = 0; i < boxes.length; i++) {
    progress?.('Reading the medicine', i / boxes.length);
    const b = boxes[i];
    let r = await readPiece(m, src, b, false);
    if (b.upright) { const f = await readPiece(m, src, b, true); if (f.conf > r.conf) r = f; }   // sideways: which way up reads surer
    if (r.text && r.conf >= 0.5) pieces.push({ ...b, ...r });
  }
  // 3. rows: pieces whose middles are within half a piece height of each other, left to right; sideways pieces are their own rows
  pieces.sort((p, q) => p.cy - q.cy);
  const rows = [];
  for (const p of pieces) {
    const flat = !p.upright, row = flat && rows.find(r => r.flat && Math.abs(r.cy - p.cy) < Math.min(r.h, p.h) / 2);
    if (row) row.items.push(p); else rows.push({ flat, cy: p.cy, h: p.h, items: [p] });
  }
  return rows.map(r => r.items.sort((p, q) => p.cx - q.cx).map(p => p.text).join(' ')).join('\n');
}
