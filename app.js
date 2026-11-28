// Medicine Check: scan a strip or box, see what it's used for, before or after food, and if it's expired; keep a list of your medicine box
// that flags expired strips and the same medicine twice. The photo is read in this page (ocr.js); nothing is sent anywhere.
import { read, lookup, expiryState, overlaps, title, sameMedicine } from './parse.js';
import { GROUPS } from './salts.js';
import { readPhoto, warmUp } from './ocr.js';
const $ = id => document.getElementById(id);
const store = { get(k, d) { try { const v = localStorage.getItem('mc.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('mc.' + k, JSON.stringify(v)); } catch { } } };
const S = { text: '', typed: false, r: null, merge: null };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function toast(t) { document.querySelectorAll('.toast').forEach(x => x.remove()); const e = el('div', 'toast', t); document.body.append(e); setTimeout(() => e.remove(), 2600); }
function show(id) { for (const s of ['start', 'reading', 'result']) $(s).hidden = s !== id; }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = e => `${MONTHS[e.month - 1]} ${e.year}`;
const FOOD = { before: 'Before food', after: 'After food', with: 'With food', empty: 'Empty stomach', any: 'With or without food' };
const sameSalts = (a, b) => a.salts.map(s => s.salt.id).sort().join() === b.salts.map(s => s.salt.id).sort().join();
const HELPER = /helps|booster|in cold tablets|in ors|in multivitamins|in cough syrups|in pain tablets|with enzymes/i;

// ---------------------------------------------------------------- one medicine
const parse = (text, typed) => typed ? lookup(text) : read(text);
const groupsOf = r => [...new Set(r.salts.map(s => s.salt.group))];
const strengthName = s => s.salt.name + (s.strength ? ' ' + s.strength : '');
function food(r) {
  if (r.external) return ['How', 'On the skin only. Don’t swallow'];
  const v = [...new Set(r.salts.map(s => s.salt.food).filter(f => f && f !== 'any'))];
  if (v.length === 1) return ['When', FOOD[v[0]]];
  return ['When', !v.length && r.salts.every(s => s.salt.food === 'any') ? FOOD.any : 'As the label or doctor says'];
}
function rxLine(r) {
  const rx = r.salts.filter(s => s.salt.rx); if (!rx.length) return '';
  if (rx.some(s => s.salt.group === 'antibiotic')) return 'Antibiotic: only on a doctor’s prescription. Finish the full course, even if you feel better.';
  if (rx.some(s => /habit-forming/i.test(s.salt.note))) return 'Prescription medicine that can be habit-forming. Only as your doctor prescribed.';
  return 'Prescription medicine: take it only as your doctor prescribed.';
}
function usesLine(r) {
  if (r.salts.length === 1) return r.salts[0].salt.uses;
  const main = r.salts.filter(s => !HELPER.test(s.salt.uses)), pick = (main.length ? main : r.salts).slice(0, 2);
  return pick.map(s => s.salt.uses.replace(/\.$/, '')).join('. ') + '.';
}
function expText(e, short) {
  const st = expiryState(e); if (!st) return ['none', short ? 'Expiry?' : 'Not read · tap to add'];
  if (st.state === 'expired') return ['expired', short ? 'Expired' : `Expired · ${when(e)}`];
  if (st.state === 'soon') return ['soon', short ? 'Expires ' + MONTHS[e.month - 1] : `Expires ${when(e)}`];
  return ['ok', short ? 'Till ' + when(e) : `Good till ${when(e)}`];
}
function tag(g, small) { const [label, col] = GROUPS[g] || GROUPS.other; const t = el('span', 'tag' + (small ? ' small' : ''), label); t.style.background = col; return t; }

// ---------------------------------------------------------------- the medicine box (saved only on this phone)
const box = () => store.get('box', []);
const boxItems = () => box().map(x => ({ ...parse(x.text, x.typed), name: x.name, src: x }));
const inBox = () => box().find(x => x.text === S.text) || (S.r?.salts.length ? boxItems().find(it => sameMedicine(it, S.r))?.src : null);
function addToBox() {
  const r = S.r; if (!r?.salts.length) return;
  const b = box(), have = inBox();
  if (have) { store.set('box', b.filter(x => x.id !== have.id)); toast('Removed from your box'); render(); renderBox(); return; }
  b.unshift({ id: Date.now(), name: title(r), text: S.text, typed: S.typed }); store.set('box', b);
  renderBox(); show('start'); toast('Added to your medicine box');
  history.replaceState(null, ''); requestAnimationFrame(() => window.scrollTo({ top: $('box').offsetTop - 12, behavior: 'smooth' }));
}
export function renderBox() {
  const items = boxItems(); $('box').hidden = !items.length; if (!items.length) return;
  const list = $('boxList'), warn = $('boxWarn'); list.textContent = ''; warn.textContent = '';
  const rank = it => ({ expired: 0, soon: 1, ok: 2 })[expiryState(it.expiry)?.state] ?? 3;
  const expired = items.filter(it => rank(it) === 0);
  if (expired.length) warn.append(el('div', 'warnbox', `${expired.length} ${expired.length > 1 ? 'medicines have' : 'medicine has'} expired: ${expired.map(i => i.name).join(', ')}.`));
  for (const o of overlaps(items)) {
    const twin = o.kind === 'same' && o.items.every(i => sameSalts(i, o.items[0]));
    const w = el('div', 'warnbox'); w.append(el('b', '', o.kind === 'same' ? `Same medicine twice: ${o.salt.name.toLowerCase()}. ` : 'Two NSAID painkillers. '),
      `${o.items.map(i => i.name).join(' and ')}. ${twin ? 'One strip scanned twice? Remove one. Different strips? Don’t take both at once.' : 'Don’t take them together.'}`); warn.append(w);
  }
  for (const it of items.sort((x, y) => rank(x) - rank(y))) {
    const row = el('button', 'item'); row.type = 'button'; row.append(el('b', '', it.name));
    const u = el('span', 'uses'); for (const g of groupsOf(it)) u.append(tag(g, true)); row.append(u);
    const [cls, txt] = expText(it.expiry, true); row.append(el('span', 'exp exppill ' + cls, txt));
    row.onclick = () => useText(it.src.text, it.src.typed); list.append(row);
  }
}

// ---------------------------------------------------------------- the result
export function useText(text, typed = false, fromScan = false) {
  text = String(text || '').trim();
  if (fromScan && S.merge && Date.now() - S.merge.at < 180000) {   // the other side of the same strip: one medicine from both scans
    const old = S.merge.text; text = `${text}\n${old}`;
    const b = box(), it = b.find(x => x.text === old); if (it) { it.text = text; it.name = title(read(text)); store.set('box', b); }
  }
  S.merge = null; S.text = text; S.typed = typed;
  if (!S.text) { show('start'); $('typed').hidden = false; toast('Type a medicine name or what the strip says.'); return; }
  render(); show('result'); window.scrollTo({ top: 0 });
  if (history.state?.v !== 'result') history.pushState({ v: 'result' }, '');   // Back from a result goes to the start, not out of the app
}
export function render() {
  const r = S.r = parse(S.text, S.typed), found = r.salts.length > 0;
  $('found').hidden = !found; $('notFound').hidden = found; $('addBtn').hidden = !found;
  // the text it read, with the medicine words marked (built from text nodes: never treated as HTML)
  const rd = $('rRead'); rd.textContent = ''; let pos = 0;
  for (const m of r.marks) { if (m.a < pos) continue; rd.append(r.text.slice(pos, m.a), el('mark', '', r.text.slice(m.a, m.b))); pos = m.b; }
  rd.append(r.text.slice(pos)); $('readWrap').open = !found;
  $('scanExpBtn').hidden = !found || !!r.expiry || S.typed;
  if (!found) {
    // the back of a strip often has only the batch, MFG and EXP: keep the expiry it read, then scan the side with the name
    const [ecls, etxt] = expText(r.expiry), hasExp = ecls !== 'none';
    $('notFoundHead').textContent = hasExp ? `${etxt.replace('Expired · ', 'Expired in ')}.` : "Couldn't find a medicine name.";
    $('notFoundWhy').textContent = hasExp ? 'No medicine name on this side. Scan the side with the name, and both scans become one medicine.'
      : S.typed ? 'Try the generic name printed on the strip, like "Paracetamol" or "Pantoprazole".' : 'Scan the side that says "Each tablet contains", closer and in good light, or type the name.';
    $('scanNameBtn').hidden = !hasExp; return;
  }
  const have = inBox(); $('addBtn').textContent = have ? 'Remove from my box' : 'Add to my box'; $('addBtn').classList.toggle('quiet', !!have);
  // the top card: name, what's in it, used for, expiry, when, prescription
  $('rName').textContent = title(r);
  const form = r.form ? r.form[0].toUpperCase() + r.form.slice(1) : '';
  $('rWhat').textContent = (r.salts.length === 1 ? [strengthName(r.salts[0]), r.form].filter(Boolean).join(' · ') : [form, `${r.salts.length} medicines inside`].filter(Boolean).join(' · ')) + (r.fromBrand ? ' (usual contents: check the strip)' : '');
  const tg = $('rTags'); tg.textContent = ''; for (const g of groupsOf(r)) tg.append(tag(g));
  $('rUses').textContent = usesLine(r);
  const [cls, txt] = expText(r.expiry), ex = $('rExp'); ex.className = 'chip exp-' + cls; ex.textContent = ''; ex.append(el('span', '', 'Expiry'), txt);
  const [fl, fv] = food(r); $('rFood').textContent = ''; $('rFood').append(el('span', '', fl), fv);
  const rx = rxLine(r); $('rRx').hidden = !rx; $('rRxText').textContent = rx;
  // notes: expired, the same medicine already in the box, then each medicine's own note (named when there are several)
  const notes = $('rNotes'); notes.textContent = '';
  if (cls === 'expired') notes.append(el('div', 'note', 'Expired: don’t take it. It may not work, and some old medicines can harm. Many chemists take old strips back.'));
  const shared = new Set(), others = boxItems().filter(it => it.src.text !== S.text && !sameMedicine(it, r));
  for (const o of overlaps([{ ...r, me: true }, ...others]).filter(o => o.items.some(i => i.me))) {
    if (o.salt) shared.add(o.salt.id);
    const others_ = o.items.filter(i => !i.me), names = others_.map(i => i.name), many = names.length > 1;
    const twin = o.kind === 'same' && others_.every(i => sameSalts(i, r));
    notes.append(el('div', 'note', twin ? `${names.join(' and ')} in your box ${many ? 'are' : 'is'} the same medicine. One strip scanned twice? Keep one. Different strips? Don’t take both at once.`
      : o.kind === 'same' ? `${names.join(' and ')} in your box also ${many ? 'have' : 'has'} ${o.salt.name.toLowerCase()}. Don’t take them together.` : `${names.join(' and ')} in your box ${many ? 'are' : 'is'} also an NSAID painkiller. Don’t take two together.`));
  }
  const seen = new Set();
  for (const s of r.salts) {
    if (!s.salt.note || shared.has(s.salt.id) || seen.has(s.salt.note) || (r.external && /stomach|skin only/i.test(s.salt.note))) continue; seen.add(s.salt.note);   // a gel doesn't upset the stomach; 'skin only' is already on the card
    const d = el('div', 'note'); if (r.salts.length > 1) d.append(el('b', '', s.salt.name + ': '), s.salt.note[0].toLowerCase() + s.salt.note.slice(1)); else d.append(s.salt.note); notes.append(d);
  }
  // what's inside: only for combinations (one medicine is already said in full on the card)
  $('rInside').hidden = r.salts.length < 2; $('rInsideT').textContent = `What's inside (${r.salts.length})`;
  const ins = $('rSalts'); ins.textContent = '';
  if (r.salts.length > 1) for (const s of r.salts) {
    const d = el('div', 'salt'); d.style.borderLeftColor = (GROUPS[s.salt.group] || GROUPS.other)[1];
    const h = el('div'); h.append(el('b', '', s.salt.name)); if (s.strength) h.append(' ', el('span', 'st', s.strength));
    const k = s.salt.what + (s.salt.food && s.salt.food !== 'any' && !r.external ? ' · ' + FOOD[s.salt.food].toLowerCase() : '');
    d.append(h, el('div', 'k', k), el('p', '', s.salt.uses)); ins.append(d);
  }
}

// ---------------------------------------------------------------- getting a medicine in
const looksRight = t => { const r = read(t); return { salts: r.fromBrand ? 0 : r.salts.length, brand: !!r.brand, exp: !!r.expiry }; };   // how much a pass of the reader found
async function fromPhoto(file) {
  show('reading'); $('photo').src = URL.createObjectURL(file); $('readSay').textContent = 'Getting the reader ready…';
  try { useText(await readPhoto(file, (what, p) => { $('readSay').textContent = `${what}… ${Math.round((p || 0) * 100)}%`; }, looksRight), false, true); }
  catch (e) { show('start'); toast(e.message || 'Could not read that photo. Type the name instead.'); }
}
const SAMPLES = [
  ['Dolo 650', 'DOLO-650\nParacetamol Tablets IP 650 mg\nEach uncoated tablet contains:\nParacetamol IP 650 mg\nB.No. DOBS3971 MFG.DT.08/2024 EXP.DT.07/2028'],
  ['Pan-D', 'PAN-D\nEach capsule contains:\nPantoprazole Sodium IP eq. to Pantoprazole 40 mg\nDomperidone IP 30 mg\nMfg: 05/2025 Exp: 04/2027'],
  ['An old antibiotic', 'Amoxycillin and Potassium Clavulanate Tablets IP\nEach film coated tablet contains:\nAmoxycillin Trihydrate IP eq. to Amoxycillin 500 mg\nPotassium Clavulanate Diluted IP eq. to Clavulanic Acid 125 mg\nMFG. 12/2023 EXP. 11/2025'],
  ['Sinarest', 'SINAREST\nEach uncoated tablet contains:\nParacetamol IP 500 mg\nPhenylephrine Hydrochloride IP 10 mg\nChlorpheniramine Maleate IP 2 mg\nCaffeine (Anhydrous) IP 30 mg\nMfg. 02/2025 Exp. 01/2028'],
  ['Montair-LC', 'MONTAIR-LC\nMontelukast Sodium IP eq. to Montelukast 10 mg\nLevocetirizine Dihydrochloride IP 5 mg\nMFD 09/2025 EXP 08/2027'],
  ['Candid cream', 'CANDID\nClotrimazole Cream IP 1% w/w\nFor external use only\nMfg. 03/2025 Exp. 02/2028'],
];
for (const [name, text] of SAMPLES) { const b = el('button', '', name); b.type = 'button'; b.onclick = () => useText(text); $('samples').append(b); }
$('cam').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) fromPhoto(f); };
$('pick').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) fromPhoto(f); };
$('scanBtn').addEventListener('pointerdown', () => warmUp());
$('typeBtn').onclick = () => { $('typed').hidden = !$('typed').hidden; $('samples').hidden = true; if (!$('typed').hidden) $('typedText').focus(); };
$('typedGo').onclick = () => { const t = $('typedText').value.trim(); useText(t, t.length < 40 && !/\n/.test(t)); };
$('typedText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && $('typedText').value.length < 40) { e.preventDefault(); $('typedGo').onclick(); } });
$('sampleBtn').onclick = () => { $('samples').hidden = !$('samples').hidden; $('typed').hidden = true; };
$('addBtn').onclick = addToBox;
// expiry not read (faint dotted print): pick the month and year; it's added to the medicine's text, so the box keeps it too
$('rExp').onclick = () => {
  if (S.r?.expiry) return; const i = $('expPick'); i.value = '';
  try { i.showPicker(); } catch { const v = prompt('Expiry month and year on the strip, like 07/2027'); const m = v && v.match(/(\d{1,2})\s*[\/\-. ]\s*(\d{2,4})/); if (m) setExpiry(m[1], m[2]); }
};
$('expPick').onchange = () => { const v = $('expPick').value; if (v) { const [y, m] = v.split('-'); setExpiry(m, y); } };
function setExpiry(m, y) {
  const old = S.text; S.text = `${S.text}\nEXP ${String(m).padStart(2, '0')}/${y}`;
  const b = box(), it = b.find(x => x.text === old); if (it) { it.text = S.text; store.set('box', b); }
  render(); renderBox();
}
$('againBtn').onclick = () => { S.merge = null; $('scanBtn').onclick(); };
const scanOtherSide = () => { S.merge = { text: S.text, at: Date.now() }; $('scanBtn').onclick(); };
$('scanExpBtn').onclick = scanOtherSide; $('scanNameBtn').onclick = scanOtherSide;
$('clearBox').onclick = () => { if (confirm('Remove every medicine from your box list? (This only clears the list on this phone.)')) { store.set('box', []); renderBox(); } };
$('fixBtn').onclick = () => { show('start'); $('samples').hidden = true; $('typed').hidden = false; $('typedText').value = S.text; $('typed').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
$('shareBtn').onclick = async () => {
  const r = S.r; if (!r) return; const link = location.origin + location.pathname.replace(/index\.html$/, '');
  const lines = r.salts.length ? [`${title(r)}: ${usesLine(r).replace(/\.$/, '').toLowerCase()}`, r.salts.map(strengthName).join(' + '),
    expiryState(r.expiry)?.state === 'expired' ? `⚠️ EXPIRED (${when(r.expiry)}). Don't take it.` : r.expiry ? `Expiry: ${when(r.expiry)}` : '', food(r)[1], rxLine(r)].filter(Boolean) : ['Medicine Check'];
  const text = `${lines.join('\n')}\n\nCheck any medicine free: ${link}`;
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it in your family chat.'); return; } catch { }
  window.prompt('Copy this and send it:', text);
};

// ---------------------------------------------------------------- the in-app camera (from Veg Check): point at the strip, tap Scan
let stream = null, track = null, caps = {}, camBusy = false, pausedByHide = false, focusBack = 0, noLive = false;
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|Snapchat|Line\//i.test(navigator.userAgent);
if (IN_APP) $('inapp').hidden = false;
const HINT = 'Fit the medicine name in the box · tap to focus';
const camStream = id => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 2560 }, height: { ideal: 1440 } } });
const capsOf = t => { try { return t.getCapabilities ? t.getCapabilities() : {}; } catch { return {}; } };
async function startStream() {
  const saved = store.get('camId', null);
  try { stream = await camStream(saved); } catch (err) { if (!saved) throw err; store.set('camId', null); stream = await camStream(null); }
  track = stream.getVideoTracks()[0]; caps = capsOf(track);
  if (caps.focusMode && !caps.focusMode.includes('continuous') && !caps.focusMode.includes('single-shot')) {   // a lens that can't focus: try the other back cameras
    const backs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && /back|rear|environment/i.test(d.label) && d.deviceId !== track.getSettings().deviceId);
    for (const d of backs.slice(0, 3)) {
      try {
        const s2 = await camStream(d.deviceId), t2 = s2.getVideoTracks()[0], c2 = capsOf(t2);
        if (c2.focusMode?.includes('continuous')) { stream.getTracks().forEach(t => t.stop()); stream = s2; track = t2; caps = c2; store.set('camId', d.deviceId); break; }
        s2.getTracks().forEach(t => t.stop());
      } catch { }
    }
  }
  const v = $('video'); v.srcObject = stream; v.play().catch(() => { });
  const adv = {};
  if (caps.focusMode?.includes('continuous')) adv.focusMode = 'continuous';
  if (caps.exposureMode?.includes('continuous')) adv.exposureMode = 'continuous';
  if (caps.whiteBalanceMode?.includes('continuous')) adv.whiteBalanceMode = 'continuous';
  if (Object.keys(adv).length) track.applyConstraints({ advanced: [adv] }).catch(() => { });
  const z = caps.zoom; $('zoom').hidden = !(z && z.max >= 1.5);
  if (!$('zoom').hidden) setZoom(store.get('zoom2', true));
  $('torch').hidden = !caps.torch; $('torch').classList.remove('on');
  track.addEventListener('ended', () => { if (!pausedByHide && !$('camview').hidden) { closeCamera(); toast('The camera stopped. Tap Scan to start it again.'); } });
}
function stopStream() { stream?.getTracks().forEach(t => t.stop()); stream = track = null; }
async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { $('cam').click(); return; }
  if (camBusy) return; camBusy = true; pausedByHide = false;
  try { await startStream(); }
  catch (e) {
    camBusy = false; stopStream(); noLive = true; $('cam').click();
    toast(e?.name === 'NotAllowedError' ? 'Camera access is off for this page. Tap Scan again to take a photo instead.' : 'No live camera here. Tap Scan again to take a photo instead.');
    return;
  }
  camBusy = false; $('camhint').textContent = HINT;
  $('camview').hidden = false; document.body.style.overflow = 'hidden';
  if (history.state?.v !== 'cam') history.pushState({ v: 'cam' }, '');
}
function closeCamera(fromBack = false) {
  stopStream(); clearTimeout(focusBack);
  $('camview').hidden = true; document.body.style.overflow = ''; $('guide').querySelector('.sweep')?.remove(); $('shutter').disabled = false;
  if (!fromBack && history.state?.v === 'cam') history.back();
}
function setZoom(on) {
  const z = caps.zoom; if (!track || !z) return;
  const val = on ? Math.min(2, z.max) : Math.max(1, z.min); store.set('zoom2', on);
  track.applyConstraints({ advanced: [{ zoom: val }] }).then(() => { $('zoom').textContent = on ? '2×' : '1×'; $('zoom').classList.toggle('on', on); }).catch(() => { $('zoom').hidden = true; });
}
function videoPoint(clientX, clientY) {
  const v = $('video'), vw = v.videoWidth, vh = v.videoHeight; if (!vw) return null;
  const R = v.getBoundingClientRect(), k = Math.max(R.width / vw, R.height / vh), ox = (vw * k - R.width) / 2, oy = (vh * k - R.height) / 2;
  return { x: Math.min(1, Math.max(0, (clientX - R.left + ox) / k / vw)), y: Math.min(1, Math.max(0, (clientY - R.top + oy) / k / vh)) };
}
function tapFocus(e) {
  if (e.target.closest('button, select') || !track) return;
  const r = $('ring'); r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; r.hidden = false; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go');
  const p = videoPoint(e.clientX, e.clientY), sup = navigator.mediaDevices.getSupportedConstraints?.() || {}, adv = {};
  if (p && sup.pointsOfInterest) adv.pointsOfInterest = [p];
  if (caps.focusMode?.includes('single-shot')) adv.focusMode = 'single-shot';
  if (!Object.keys(adv).length) return;
  track.applyConstraints({ advanced: [adv] }).catch(() => { });
  clearTimeout(focusBack); focusBack = setTimeout(() => { if (track && caps.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => { }); }, 4000);
}
const nextFrame = v => new Promise(r => v.requestVideoFrameCallback ? v.requestVideoFrameCallback(() => r()) : requestAnimationFrame(() => r()));
function sharpness(c) {
  const w = 320, h = Math.max(8, Math.round(c.height * w / c.width)), s = document.createElement('canvas'); s.width = w; s.height = h;
  const g = s.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data, y = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) y[i] = d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114;
  let sum = 0, sq = 0, n = 0;
  for (let r = 1; r < h - 1; r++) for (let q = 1; q < w - 1; q++) { const i = r * w + q, L = 4 * y[i] - y[i - 1] - y[i + 1] - y[i - w] - y[i + w]; sum += L; sq += L * L; n++; }
  return n ? sq / n - (sum / n) ** 2 : 0;
}
async function sharpestBox(ms = 700, most = 12) {
  const v = $('video'), t0 = performance.now(); let best = grabBox(), bestS = best ? sharpness(best) : -1, n = 1;
  while (performance.now() - t0 < ms && n < most) { await nextFrame(v); const c = grabBox(); if (!c) break; const s = sharpness(c); if (s > bestS) { best = c; bestS = s; } n++; }
  return best;
}
function grabBox() {
  const v = $('video'), vw = v.videoWidth, vh = v.videoHeight; if (!vw) return null;
  const R = v.getBoundingClientRect(), G = $('guide').getBoundingClientRect();
  const k = Math.max(R.width / vw, R.height / vh), ox = (vw * k - R.width) / 2, oy = (vh * k - R.height) / 2;
  const sx = Math.max(0, (G.left - R.left + ox) / k), sy = Math.max(0, (G.top - R.top + oy) / k);
  const sw = Math.min(vw - sx, G.width / k), sh = Math.min(vh - sy, G.height / k);
  const c = document.createElement('canvas'); c.width = Math.round(sw); c.height = Math.round(sh);
  c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height); return c;
}
async function shoot() {
  if ($('shutter').disabled) return;
  if (!$('video').videoWidth) { toast('The camera is still starting…'); return; }
  $('shutter').disabled = true; $('camhint').textContent = 'Hold still…';
  const c = await sharpestBox(); if (!c) { $('shutter').disabled = false; $('camhint').textContent = HINT; return; }
  $('video').pause();
  const sw = el('div', 'sweep'); $('guide').append(sw); const t0 = performance.now();
  const anim = () => { if (!sw.isConnected) return; const k = ((performance.now() - t0) / 1200) % 2; sw.style.top = `${(k < 1 ? k : 2 - k) * 100}%`; requestAnimationFrame(anim); }; anim();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
  try {
    const text = await readPhoto(blob, (what, p) => { $('camhint').textContent = `${what}… ${Math.round((p || 0) * 100)}%`; }, looksRight);
    closeCamera(true); history.replaceState({ v: 'result' }, ''); useText(text, false, true);
  } catch (e) { closeCamera(); toast(e.message || 'Could not read that. Try again, a hand away from the strip.'); }
}
$('scanBtn').onclick = () => { if (noLive || !navigator.mediaDevices?.getUserMedia) $('cam').click(); else openCamera(); };
$('shutter').onclick = shoot;
$('camClose').onclick = () => closeCamera();
$('zoom').onclick = () => setZoom(!$('zoom').classList.contains('on'));
$('camview').addEventListener('pointerdown', tapFocus);
addEventListener('popstate', e => {
  const v = e.state?.v;
  if (v !== 'cam' && !$('camview').hidden) closeCamera(true);
  if (v === 'cam') { history.back(); return; }
  if (!v && !$('result').hidden) { renderBox(); show('start'); }
  if (v === 'result' && S.text) show('result');
});
document.addEventListener('visibilitychange', () => {
  if ($('camview').hidden) return;
  if (document.hidden) { pausedByHide = true; stopStream(); }
  else if (pausedByHide) { pausedByHide = false; startStream().catch(() => { closeCamera(); toast('Could not restart the camera. Tap Scan again.'); }); }
});
$('torch').onclick = () => { const on = !$('torch').classList.contains('on'); track?.applyConstraints({ advanced: [{ torch: on }] }).then(() => $('torch').classList.toggle('on', on)).catch(() => { }); };
renderBox();
window.MC = { S, useText, render, renderBox, addToBox, read, SAMPLES, store, show, $ };
