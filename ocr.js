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
export const warmUp = () => worker().catch(() => { });

// grey, contrast stretched, about 1800 px wide: strip print is small. Shiny foil has bright glare and dark print, so the stretch
// ignores the brightest 1% (the glare) when it sets white.
async function prep(file, maxW = 1800) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(async () => {
    const img = new Image(); img.src = URL.createObjectURL(file); await img.decode(); return img;
  });
  const w0 = bmp.width, h0 = bmp.height, k = Math.min(2.2, maxW / w0, maxW * 2 / h0);
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data; let lo = 255, hi = 0; const hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const y = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; p[i] = y; hist[y]++; }
  let acc = 0, n = p.length / 4; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.01 && lo === 255) lo = v; if (acc > n * 0.99) { hi = v; break; } }
  const span = Math.max(40, hi - lo);
  for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * 255 / span)); p[i] = p[i + 1] = p[i + 2] = v; }
  g.putImageData(d, 0, 0); return c;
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
export async function readPhoto(file, progress, score = () => ({ salts: 1, brand: false, exp: true })) {
  onProg = m => { if (m.status === 'recognizing text') progress?.(label, m.progress); else if (/loading|initializ/.test(m.status)) progress?.('Getting the reader ready (first time only)', m.progress); };
  let label = 'Getting the reader ready'; progress?.(label, 0);
  const [w, img] = await Promise.all([worker(), prep(file)]);
  const keep = []; let first = '', got = { salts: 0, brand: false, exp: false };
  const words = t => (t.match(/[A-Za-z]{4,}/g) || []).length;   // how much real writing a pass found (which way up the strip is)
  const pass = async (deg, psm, size, say) => {
    label = say; progress?.(label, 0);
    await w.setParameters({ tessedit_pageseg_mode: psm });
    const { data } = await w.recognize(size ? turned(img, deg, size) : img);
    if (!first) first = data.text;
    const sc = score(data.text);
    if (sc.salts || sc.brand || sc.exp) { keep.push(data.text); got = score(keep.join('\n')); }
    return data.text;
  };
  try {
    await pass(0, '6', 0, 'Reading the medicine');
    if (!(got.salts && got.exp)) {
      // the strip's sideways writing: both ways at a middle size, then the way that had real words again smaller (big letters read better small)
      const a = await pass(90, '11', 1100, 'Reading the sideways writing');
      const b = got.salts && got.exp ? '' : await pass(270, '11', 1100, 'Reading the sideways writing');
      if (!(got.salts && got.exp)) await pass(words(a) >= words(b) ? 90 : 270, '11', 650, 'Reading the big letters');
      if (!(got.salts && got.exp)) await pass(0, '11', 1100, 'Reading the small print');
    }
  } finally { await w.setParameters({ tessedit_pageseg_mode: '6' }).catch(() => { }); onProg = null; }
  return keep.length ? keep.join('\n') : first;
}
