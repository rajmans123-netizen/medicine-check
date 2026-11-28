// Medicine Check: text from a strip or box (read by ocr.js, or typed) -> the salts inside, their strength, the expiry date and the form.
// Matching is by the generic names every Indian strip prints ("Each film-coated tablet contains: Paracetamol IP 650 mg"), so any brand works.
// The reader makes typos ("Paracetarnol", "Pantoprazo1e"), so words are matched with a small edit distance, except where two medicine names
// are that close to each other (cetirizine / levocetirizine stay exact).
import { SALTS, BRANDS, saltByName } from './salts.js';

// lower case, accents off, one character in for one character out (so marks found here line up with the original text)
const fold = s => String(s || '').split('').map(c => { const d = c.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); return d.length === 1 ? d : (d[0] || ' '); }).join('')
  .replace(/[|]/g, 'l').replace(/[®™©]/g, ' ').replace(/(?<=[a-z])0(?=[a-z])/g, 'o').replace(/(?<=[a-z]{2})0(?![0-9])/g, 'o').replace(/(?<=[a-z])1(?=[a-z])/g, 'l').replace(/(?<=[a-z])5(?=[a-z])/g, 's');
// words with where they start in the folded text; letters and digits split apart ("paracetamol650mg" -> paracetamol 650 mg)
function tokens(t) {
  const out = []; const re = /[a-z]+|\d+(?:\.\d+)?/g; let m;
  while ((m = re.exec(t))) out.push({ w: m[0], a: m.index, b: m.index + m[0].length });
  return out;
}
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]); }
    if (best > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}
const allow = w => w.length >= 11 ? 2 : w.length >= 6 ? 1 : 0;
// strength words and pharmacopoeia marks that get glued onto a name by the reader ("paracetamolip")
const GLUE = ['ip', 'bp', 'usp', 'ph', 'eur', 'eq', 'equivalent'];

// ---------------------------------------------------------------- the patterns, built once
let PATS = null;
function patterns() {
  if (PATS) return PATS;
  const list = [];
  for (const s of SALTS) for (const w of s.words) list.push({ kind: 'salt', salt: s, toks: tokens(fold(w)).map(x => x.w) });
  for (const b of BRANDS) if (b.salts.length) list.push({ kind: 'brand', brand: b, toks: tokens(b.key).map(x => x.w) });
  // medicine words that are within typo distance of each other only match exactly
  const words = [...new Set(list.filter(p => p.kind === 'salt').flatMap(p => p.toks).filter(w => w.length >= 6))], exact = new Set();
  for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) {
    const a = words[i], b = words[j], k = Math.max(allow(a), allow(b));
    if (a[0] === b[0] && lev(a, b, k) <= k) { exact.add(a); exact.add(b); }
  }
  // most words first, then the longest: "levocetirizine" before "cetirizine", "zinc oxide" before "zinc"
  list.sort((x, y) => y.toks.length - x.toks.length || y.toks.join('').length - x.toks.join('').length);
  PATS = { list, exact }; return PATS;
}
const COMMON = new Set(['tablet', 'tablets', 'capsule', 'capsules', 'contains', 'colour', 'color', 'excipients', 'store', 'protect', 'children', 'dosage', 'directed',
  'physician', 'manufactured', 'marketed', 'limited', 'pharma', 'pharmaceuticals', 'warning', 'schedule', 'prescription', 'medical', 'practitioner', 'retail', 'mixture']);
let PREFIX = null;   // how many medicine words start with each 7+ letter beginning
function uniquePrefix(tok) {
  if (!PREFIX) { PREFIX = new Map(); for (const p of patterns().list) if (p.kind === 'salt' && p.toks.length === 1 && p.toks[0].length >= 10) for (let k = 7; k < p.toks[0].length; k++) { const pre = p.toks[0].slice(0, k); PREFIX.set(pre, (PREFIX.get(pre) || 0) + 1); } }
  return PREFIX.get(tok) === 1;
}
function wordHit(tok, pw, exact) {
  if (tok === pw) return true;
  if (tok.length >= 7 && pw.length >= 10 && pw.startsWith(tok) && uniquePrefix(tok)) return true;   // a long name cut off at the photo's edge (ondanse -> ondansetron)
  if (pw.length < 6 || exact.has(pw) || COMMON.has(tok) || tok[0] !== pw[0]) return false;
  if (tok.length > pw.length + 1 && tok.startsWith(pw) && GLUE.includes(tok.slice(pw.length))) return true;
  return lev(tok, pw, allow(pw)) <= allow(pw);
}

// a brand word: exact; a one-word brand of 5+ letters can also have up to 4 letters stuck on (ondememd: the (R) read as E) or be one letter off (7+ letters)
function brandWord(tok, bw, n) {
  if (tok === bw) return true;
  const lk = x => x.replace(/0/g, 'o').replace(/[1i]/g, 'l');   // the reader's look-alikes: 0/o and 1/i/l ("Doi0" = Dolo)
  if (!/\d/.test(bw) && /[a-z]/.test(tok) && lk(tok) === lk(bw)) return true;
  if (n > 1 || bw.length < 5 || /\d/.test(bw) || tok[0] !== bw[0]) return false;
  if (tok.startsWith(bw) && tok.length - bw.length <= 4) return true;
  return bw.length >= 7 && lev(tok, bw, 1) <= 1;
}
// ---------------------------------------------------------------- reading the text
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const yr = y => (y = +y, y < 100 ? 2000 + y : y);
function dates(raw) {   // every month/year date in the text, with the word in front of it (exp, mfg)
  const t = raw.toLowerCase().replace(/(?<=\d)[oO](?=\d|\b)/g, '0').replace(/(?<=\b|\d)[lI](?=\d)/g, '1'), out = [];
  const re = /(?:(?<![a-z])(exp(?:iry)?|e\.\s?d\.?(?![a-z])|use\s*(?:before|by)|best\s*before|mf[gd]|mfd|mfg|manufactured|d\.?o\.?m\.?(?![a-z]))\W{0,12}(?:date\W{0,4})?)?(?:(\d{1,2})\s?(?:[\/\-]\s?(\d{4}|\d{2})|\.\s?(\d{4}))(?![\/\-.]?\d)|(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s?[\/\-.,'’]?\s?(\d{4}|\d{2})\b)/g;
  let m;
  while ((m = re.exec(t))) {
    const month = m[2] ? +m[2] : MON[m[5]], year = yr(m[3] || m[4] || m[6]);
    if (!month || month > 12 || year < 2000 || year > 2045) continue;
    if (/(rs|inr|mrp|₹|price)\W{0,6}$/.test(t.slice(Math.max(0, m.index - 10), m.index + (m[1] ? m[1].length : 0)))) continue;   // a price, not a date
    const label = m[1] ? (/^(exp|e\.?\s?d|use|best)/.test(m[1]) ? 'exp' : 'mfg') : '';
    out.push({ month, year, label, at: m.index, y4: (m[3] || m[4] || m[6]).length === 4 });
  }
  // after an EXP / MFG label the printer's dotted dates come out loose: "EXP 11 2027", "EXP.112027", "FXP.11/27", "Exp.Dt: 1 1/2027", "EXP O7/2O28".
  // Read the few characters after each label with looser rules (they're only trusted because of the label).
  const LBL = /(?<![a-z])(exp(?:iry)?|[ef]\s?[xk]\s?p|use\s*(?:before|by)|best\s*before|mf[gdo9]|mfd|manufactured|mfg)(?![a-z]{2})/g; let L;
  while ((L = LBL.exec(t))) {
    let w = t.slice(L.index + L[0].length, L.index + L[0].length + 22).replace(/^\W{0,4}(?:date|dt|d)?\W{0,4}/, '');
    const name = w.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\W{0,3}(\d{4}|\d{2})(?!\d)/);
    let month, year;
    if (name) { month = MON[name[1]]; year = yr(name[2]); }
    else {
      w = w.replace(/[o]/g, '0').replace(/[il|!]/g, '1').replace(/(\d)\s(?=\d)/g, '$1');   // letters the reader puts in numbers; "1 1/2027" -> "11/2027"
      // after a label, a 20xx year can run straight into the next word ("EXP.10/2026INCL" read as "10/20261ncu"): take its first 4 digits
      const m2 = w.match(/^(\d{1,2})\s*[\/\-.,]\s*(20[2-4]\d)/) || w.match(/^(\d{1,2})\s*[\/\-.,]\s*(\d{4}|\d{2})(?!\d)/) || w.match(/^(\d{2})(\d{4}|\d{2})(?!\d)/);
      if (m2) { month = +m2[1]; year = yr(m2[2]); }
      var y4 = !!(m2 && m2[2].length === 4) || !!(name && name[2].length === 4);
    }
    if (!month || month > 12 || year < 2000 || year > 2045) continue;
    const label = /^(e|f|use|best)/.test(L[1]) ? 'exp' : 'mfg', at = L.index;
    if (!out.some(d => d.month === month && d.year === year && Math.abs(d.at - at) < 30)) out.push({ month, year, label, at, y4 });
    else for (const d of out) if (d.month === month && d.year === year && !d.label) d.label = label;
  }
  // anywhere: month + a 20xx year with one garbled separator ("11f2024", "11;2024", "10/2026"), labelled by the letters just before it,
  // which the reader also garbles ("XP.", "CXP.", "E*P.", "MEG."). A date with no separator at all needs a label.
  const LOOSE = /(?<![\d.])(0?[1-9]|1[0-2])\s?([\/\-.,;:|fil£]?)\s?(20[2-4]\d)(?!\d)/g; let G;
  while ((G = LOOSE.exec(t))) {
    const month = +G[1], year = +G[3], at = G.index, label = labelBefore(t, at);
    if (!G[2] && !label) continue;
    if (/(rs|inr|mrp|₹|price)\W{0,6}$/.test(t.slice(Math.max(0, at - 10), at))) continue;
    const have = out.find(d => d.month === month && d.year === year && Math.abs(d.at - at) < 30);
    if (have) { if (!have.label) have.label = label; } else out.push({ month, year, label, at, y4: true });
  }
  for (const d of out) if (!d.label) d.label = labelBefore(t, d.at);
  out.sort((x, y) => x.at - y.at);
  // a label on its own line just above or before the date ("EXP.\n06/2026"): look back a few characters
  for (const d of out) if (!d.label) { const back = t.slice(Math.max(0, d.at - 16), d.at); if (/exp|e\.d|use\s*b/.test(back)) d.label = 'exp'; else if (/mf[gd]|mfd|manuf/.test(back)) d.label = 'mfg'; }
  return out;
}
// the few letters right before a date, as the reader garbles them: two of E-X-P in place ("exp", "xp", "cxp", "e*p", "ekp") = expiry;
// two of M-F-G ("mfg", "meg", "mfd", "mfo") = made on
function labelBefore(t, at) {
  const back = t.slice(Math.max(0, at - 14), at).replace(/\s*(?:date|dt|d)?\W*$/, '');
  if (/(use\s*(?:before|by)|best\s*before|expiry|e\.\s?d)$/.test(back)) return 'exp';
  if (/(manufactured|mfd|m\.f\.g)$/.test(back)) return 'mfg';
  const w = back.slice(-3).padStart(3, ' ');
  const e = (w[0] === 'e') + (/[xk]/.test(w[1])) + (w[2] === 'p'), m = (w[0] === 'm') + (/[fe]/.test(w[1])) + (/[gdo9]/.test(w[2]));
  if (e >= 2 || /xp$/.test(back)) return 'exp';
  if (m >= 2) return 'mfg';
  return '';
}
export function expiry(raw) {
  const ds = dates(raw); if (!ds.length) return null;
  let e = ds.find(d => d.label === 'exp');
  if (!e) { const others = ds.filter(d => d.label !== 'mfg'); if (ds.some(d => d.label === 'mfg') && others.length) e = others[others.length - 1]; }
  if (!e && ds.length >= 2) e = ds.slice().sort((a, b) => a.year - b.year || a.month - b.month).pop();   // two dates, no labels read: the later one
  if (!e && ds.length === 1) { const d = ds[0], now = new Date(); if (d.y4 && d.year * 12 + d.month > now.getFullYear() * 12 + now.getMonth() + 1) e = d; }   // one future date (full 4-digit year) can't be the made-on date; a cut-off "10/29" isn't trusted
  if (!e) return null;
  return { month: e.month, year: e.year, sure: e.label === 'exp' };
}
export function expiryState(e, now = new Date()) {
  if (!e) return null;
  const end = new Date(e.year, e.month, 0, 23, 59, 59), months = (e.year - now.getFullYear()) * 12 + (e.month - (now.getMonth() + 1));
  if (end < now) return { state: 'expired', months };
  if (months <= 2) return { state: 'soon', months };
  return { state: 'ok', months };
}
const FORMS = [['cream', /\bcream\b/], ['ointment', /\bointment\b/], ['gel', /\bgel\b/], ['lotion', /\blotion\b/], ['shampoo', /\bshampoo\b/], ['eye/ear drops', /\b(eye|ear|nasal)\s*drops?\b/],
  ['nasal spray', /\bnasal\s*spray\b/], ['inhaler', /\b(inhaler|rotacaps?|respules?|metered dose)\b/], ['injection', /\b(injection|vial|ampoule)\b/], ['syrup', /\b(syrup|suspension|oral solution|elixir|linctus)\b/],
  ['sachet', /\b(sachet|granules|oral powder)\b/], ['capsule', /\bcapsules?\b/], ['tablet', /\b(tablets?|tabs?)\b/], ['drops', /\bdrops\b/]];
const EXTERNAL = new Set(['cream', 'ointment', 'gel', 'lotion', 'shampoo']);
const unit = (num, u) => { u = u.replace(/\s+/g, '').replace('µg', 'mcg').replace(/^ug$/, 'mcg').replace(/^(i\.?u\.?|[1lj]u)$/, 'IU').replace(/^(mo|ma|rng|mq|m9)$/, 'mg');   // the reader's typos for mg and IU
  return u.startsWith('%') ? `${num}% ${u.slice(1)}`.trim() : `${num} ${u}`; };
// colours and fillers that look like medicine words; and words that only count where the pack says what it is
const IGNORE = ['iron oxide', 'iron oxides', 'ferric oxide', 'ferric oxides', 'zinc stearate', 'calcium stearate', 'dicalcium phosphate', 'dibasic calcium phosphate', 'carmellose sodium'];
const NEEDS = { 'Hypromellose': /eye|ophthalmic|drops|tears|w\/v/, 'Carboxymethylcellulose': /eye|ophthalmic|drops|tears|w\/v/, 'Hyaluronic acid': /eye|ophthalmic|drops|tears|w\/v|gel|cream|serum|inj/, 'Urea': /cream|lotion|ointment|w\/w/ };
// "Excipients: ...", "Colours: ...", "Flavour ...": the rest of that line or sentence lists fillers, not medicines
function zones(t) {
  const out = [], re = /\b(excipients?|colou?rs?|inactive ingredients?|coating agents?|flavou?r(?:s|ed|ing)?|preservatives?|sweetening agents?|in a (?:gel|cream) base|base q\.?s)\b/g; let m;
  while ((m = re.exec(t))) { const rest = t.slice(m.index), end = rest.search(/\n|\.(?:\s|$)/); out.push([m.index, m.index + (end < 0 ? rest.length : Math.max(end, m[0].length))]); }
  return out;
}
export function read(text) {
  const raw = String(text || ''), t = fold(raw), toks = tokens(t), { list, exact } = patterns();
  const used = new Array(toks.length).fill(false), hits = [], Z = zones(t), inZone = x => Z.some(([z0, z1]) => x >= z0 && x < z1);
  for (const ig of IGNORE) { const w = ig.split(' '); for (let i = 0; i + w.length <= toks.length; i++) if (w.every((x, k) => toks[i + k].w === x)) for (let k = 0; k < w.length; k++) used[i + k] = true; }
  toks.forEach((x, i) => { if (inZone(x.a)) used[i] = true; });
  for (const p of list) {
    const n = p.toks.length;
    for (let i = 0; i + n <= toks.length; i++) {
      if (used[i]) continue;
      let ok = true;
      for (let k = 0; k < n && ok; k++) ok = !used[i + k] && (p.kind === 'brand' ? brandWord(toks[i + k].w, p.toks[k], n) : wordHit(toks[i + k].w, p.toks[k], exact));
      if (!ok) continue;
      if (p.kind === 'salt' && NEEDS[p.salt.name] && !NEEDS[p.salt.name].test(t)) continue;
      if (p.kind === 'brand' && p.toks.length === 1 && p.toks[0].length < 4 && !/\d/.test(t.slice(toks[i].b, toks[i].b + 6))) continue;   // short brands ("Pan", "Mox") only with a strength after them
      for (let k = 0; k < n; k++) used[i + k] = true;
      hits.push({ ...p, a: toks[i].a, b: toks[i + n - 1].b, i });
    }
  }
  hits.sort((x, y) => x.a - y.a);
  // the salts, in the order printed, each with the first strength after it on the same line
  const salts = [];
  for (const h of hits.filter(h => h.kind === 'salt')) {
    const line = t.slice(h.b, (t.indexOf('\n', h.b) + 1 || t.length + 1) - 1).slice(0, 60);
    const m = line.match(/^[^\n]*?(\d+(?:\.\d+)?)\s*(mg|mcg|µg|ug|gm|g|iu|i\.u\.|[1lj]u|%\s*w\/w|%\s*w\/v|%|ml|lac|million|billion|mo|ma|rng|mq|m9)\b/);
    const before = m ? line.slice(0, m.index) : '';
    const strength = m && !hits.some(o => o.kind === 'salt' && o.salt !== h.salt && o.a > h.b && o.a < h.b + (m.index || 0)) && !/[a-z]{3,}\s*:/.test(before) ? unit(m[1], m[2]) : '';
    const have = salts.find(s => s.salt === h.salt);
    if (have) { if (!have.strength && strength) have.strength = strength; continue; }
    salts.push({ salt: h.salt, strength, a: h.a, b: h.b });
  }
  const brandHit = hits.find(h => h.kind === 'brand');
  const form = (FORMS.find(([, re]) => re.test(t)) || [])[0] || '';
  const external = /for external use|external use only|not (to be|for) (taken|swallowed|oral)/.test(t) || EXTERNAL.has(form);
  let fromBrand = false, list2 = salts;
  if (!salts.length && brandHit) { list2 = brandHit.brand.salts.map(s => ({ salt: s, strength: '' })); fromBrand = true; }
  return {
    text: raw, salts: list2, fromBrand, brand: brandHit ? brandHit.brand.name : '', form, external,
    expiry: expiry(raw), marks: hits.map(h => ({ a: h.a, b: h.b, kind: h.kind })), folded: t,
  };
}
// the name to show: the brand as printed plus the number after it ("Dolo 650"), else the salts
export function title(r) {
  const bm = r.marks.find(m => m.kind === 'brand');
  if (r.brand && bm) { const n = r.folded.slice(bm.b, bm.b + 10).match(/^[\s\-–]*(\d{2,4})(?!\s*(?:mg|mcg|ml|g|iu|%))\b/); return r.brand + (n ? ' ' + n[1] : ''); }
  if (r.brand) return r.brand;
  const ss = r.salts; if (!ss.length) return '';
  return ss.length === 1 ? ss[0].salt.name + (ss[0].strength ? ' ' + ss[0].strength : '') : ss.slice(0, 3).map(s => s.salt.name).join(' + ') + (ss.length > 3 ? ' + more' : '');
}
// the same strip scanned twice: the same salts AND the same brand (or, if no brand was read, the same expiry). Two different brands of the
// same medicine (Dolo and Crocin, both paracetamol 650 mg) are NOT the same strip: that's exactly the double dose to warn about.
export function sameMedicine(a, b) {
  if (a.salts.map(s => s.salt.id + s.strength).sort().join() !== b.salts.map(s => s.salt.id + s.strength).sort().join()) return false;
  if (a.brand || b.brand) return a.brand === b.brand;
  return !!(a.expiry && b.expiry && a.expiry.month === b.expiry.month && a.expiry.year === b.expiry.year);
}
// a typed name: a brand ("dolo 650") or a salt ("paracetamol")
export function lookup(q) {
  const r = read(q); if (r.salts.length) return r;
  const k = fold(q).replace(/[^a-z0-9]+/g, ' ').trim(), b = BRANDS.find(x => x.key === k || k.startsWith(x.key + ' '));
  if (b && b.salts.length) return { ...r, salts: b.salts.map(s => ({ salt: s, strength: '' })), fromBrand: true, brand: b.name };
  return r;
}
// two or more medicines in the box with the same salt, or two different NSAID painkillers. Only for things you swallow, and only where
// doubling up matters: creams, balms and drops, vitamins, probiotics, antacids and helper ingredients (caffeine, menthol…) are left out.
const SAFE_TWICE = new Set(['vitamin', 'probiotic', 'ors']);
const SAFE_SALTS = new Set(['Caffeine', 'Menthol', 'Camphor', 'Eucalyptus oil', 'Methyl salicylate', 'Linseed oil', 'Capsaicin', 'Simethicone', 'Aluminium hydroxide',
  'Magnesium hydroxide', 'Magnesium trisilicate', 'Magnesium aluminium silicate', 'Magaldrate', 'Sodium bicarbonate', 'Sodium alginate', 'Peppermint oil',
  'Serratiopeptidase', 'Trypsin-chymotrypsin', 'Bromelain', 'Rutoside', 'Ammonium chloride', 'Ispaghula (isabgol)']);
export function overlaps(items) {
  const out = [], by = new Map(); items = items.filter(it => !it.external);
  for (const it of items) for (const s of it.salts || []) { const id = s.salt.id; if (!by.has(id)) by.set(id, []); if (!by.get(id).includes(it)) by.get(id).push(it); }
  for (const [id, its] of by) if (its.length > 1) { const salt = SALTS[id]; if (!SAFE_TWICE.has(salt.group) && !SAFE_SALTS.has(salt.name)) out.push({ salt, items: its, kind: 'same' }); }
  const nsaid = items.filter(it => (it.salts || []).some(s => s.salt.what === 'Painkiller (NSAID)'));
  const kinds = new Set(nsaid.flatMap(it => it.salts.filter(s => s.salt.what === 'Painkiller (NSAID)').map(s => s.salt.id)));
  if (nsaid.length > 1 && kinds.size > 1) out.push({ kind: 'nsaid', items: nsaid });
  return out;
}
export { SALTS, BRANDS, saltByName };
