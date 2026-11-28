import { readCanvas, load } from './paddle.js';
// Reads a photo of a strip or box in this page with tesseract.js (WebAssembly). Only the reader and its English model are
// downloaded, once; the photo itself is never sent anywhere.
const TJS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let workerP = null, onProg = null;

function loadScript(src) {
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load the reader. Check your internet for the first scan.')); document.head.append(s); });
}
function worker() {
  if (!workerP) workerP = (async () => {
    if (!window.Tesseract) await loadScript(TJS);
    const w = await window.Tesseract.createWorker('eng', 1, { logger: m => onProg && onProg(m) });
    // Sauvola thresholding decides dark/light patch by patch: shiny foil has glare in one corner and shade in another
    await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', thresholding_method: '2' });
    return w;
  })().catch(e => { workerP = null; throw e; });
  return workerP;
}

// Two copies of the photo, about 1800 px wide (strip print is small), each contrast-stretched:
// - grey: ordinary brightness; shiny foil's glare is the brightest 1% and is ignored when setting white
// - ink: the darkest of red, green and blue, smoothed 3x3. Printed ink (blue, black, red) stays dark and grey foil stays light,
//   so the embossed diamond pattern on foil fades and the batch / MFG / EXP print stands out
async function prep(file, maxW = 1800) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(async () => {
    const img = new Image(); img.src = URL.createObjectURL(file); await img.decode(); return img;
  });
  const w0 = bmp.width, h0 = bmp.height, k = Math.min(2.2, maxW / w0, maxW * 2 / h0), W = Math.round(w0 * k), H = Math.round(h0 * k);
  const src = document.createElement('canvas'); src.width = W; src.height = H;
  const sg = src.getContext('2d', { willReadFrequently: true }); sg.fillStyle = '#fff'; sg.fillRect(0, 0, W, H); sg.drawImage(bmp, 0, 0, W, H);
  const px = sg.getImageData(0, 0, W, H).data, n = W * H, lum = new Uint8ClampedArray(n), dark = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) { const r = px[i], g = px[i + 1], b = px[i + 2]; lum[j] = (r * 299 + g * 587 + b * 114) / 1000; dark[j] = Math.min(r, g, b); }
  const ink = new Uint8ClampedArray(n), v = new Array(9);   // 3x3 median of the darkest channel
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!x || !y || x === W - 1 || y === H - 1) { ink[y * W + x] = dark[y * W + x]; continue; }
    let q = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v[q++] = dark[(y + dy) * W + x + dx];
    v.sort((p, r) => p - r); ink[y * W + x] = v[4];
  }
  const canvasOf = (arr, hiCut) => {
    const hist = new Uint32Array(256); for (let j = 0; j < n; j++) hist[arr[j]]++;
    let lo = 255, hi = 0, acc = 0; for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc > n * 0.01 && lo === 255) lo = t; if (acc > n * hiCut) { hi = t; break; } }
    const span = Math.max(40, hi - lo), c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), d = g.createImageData(W, H), o = d.data;
    for (let j = 0, i = 0; j < n; j++, i += 4) { const t = Math.max(0, Math.min(255, (arr[j] - lo) * 255 / span)); o[i] = o[i + 1] = o[i + 2] = t; o[i + 3] = 255; }
    g.putImageData(d, 0, 0); return c;
  };
  const kc = Math.min(1, 1600 / Math.max(W, H)), color = document.createElement('canvas'); color.width = Math.round(W * kc); color.height = Math.round(H * kc);
  color.getContext('2d').drawImage(src, 0, 0, color.width, color.height);
  return { grey: canvasOf(lum, 0.99), ink: canvasOf(ink, 0.99), color };
}

// a turned (and smaller) copy: strips print the medicine name and the expiry sideways, often in big letters
function turned(src, deg, maxSide) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height)), w = Math.round(src.width * k), h = Math.round(src.height * k);
  const c = document.createElement('canvas'); [c.width, c.height] = deg % 180 ? [h, w] : [w, h];
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(src, -w / 2, -h / 2, w, h); return c;
}
// Reads the photo the normal way first. If that finds no medicine name, or no expiry, it tries the photo turned sideways both ways
// (and a scattered-text pass), keeping the text from every pass that found something. score(text) -> { salts, brand, exp }.
// The Tesseract passes (the helper): only the expiry pass when the medicine is already known, or all of them when nothing was found
async function tesseractPasses(img, progress, score, start, onlyDate) {
  onProg = m => { if (m.status === 'recognizing text') progress?.(label, m.progress); else if (/loading|initializ/.test(m.status)) progress?.('Getting the reader ready (first time only)', m.progress); };
  let label = 'Getting the reader ready'; progress?.(label, 0);
  const w = await worker();
  const keep = start ? [start] : []; let first = '', got = score(start || '');
  const words = t => (t.match(/[A-Za-z]{4,}/g) || []).length;   // how much real writing a pass found (which way up the strip is)
  const done = () => got.salts && got.exp;
  // thr: '2' = Sauvola (patch by patch: glare and shade on foil), '0' = Otsu (one cut: clean on the ink copy)
  const pass = async (canvas, deg, psm, size, thr, say) => {
    label = say; progress?.(label, 0);
    await w.setParameters({ tessedit_pageseg_mode: psm, thresholding_method: thr });
    const { data } = await w.recognize(size || deg ? turned(canvas, deg, size || 1800) : canvas);
    if (!first) first = data.text;
    const sc = score(data.text);
    if (sc.salts || sc.brand || sc.exp) { keep.push(data.text); got = score(keep.join('\n')); }
    return data.text;
  };
  try {
    if (onlyDate) { await pass(img.ink, 0, '11', 0, '0', 'Looking for the expiry date'); }
    else {
      await pass(img.grey, 0, '6', 0, '2', 'Reading it another way');
      if (!got.exp) await pass(img.ink, 0, '11', 0, '0', 'Looking for the expiry date');
      if (!done()) {
        const a = await pass(img.grey, 90, '11', 1100, '2', 'Reading the sideways writing');
        const b = done() ? '' : await pass(img.grey, 270, '11', 1100, '2', 'Reading the sideways writing');
        if (!done()) await pass(img.grey, words(a) >= words(b) ? 90 : 270, '11', 650, '2', 'Reading the big letters');
      }
    }
  } finally { await w.setParameters({ tessedit_pageseg_mode: '6', thresholding_method: '2' }).catch(() => { }); onProg = null; }
  return keep.length ? keep.join('\n') : (start || first);
}

// The photo -> text with PaddleOCR (paddle.js), straight from a colour copy. Tesseract only runs if PaddleOCR can't load or run on this phone.
// score(text) -> { salts (read from the ingredients, not guessed from a brand), brand, exp } (used by the Tesseract fallback)
async function colorCopy(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(async () => {
    const img = new Image(); img.src = URL.createObjectURL(file); await img.decode(); return img;
  });
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c;
}
export async function readPhoto(file, progress, score = () => ({ salts: 1, brand: false, exp: true })) {
  progress?.('Getting the reader ready', 0);
  try { return await readCanvas(await colorCopy(file), progress); }
  catch (e) { console.warn('PaddleOCR could not run here, using Tesseract', e); return tesseractPasses(await prep(file), progress, score, '', false); }
}
export const warmUp = () => { load().catch(() => { }); };
