// Making recognized speech read well as captions. Pure functions (no DOM), unit-tested in tests/test_captions.mjs.
//  - correctWords: fixes what speech recognition gets wrong in Korean — a particle split off its word ("사과 를"),
//    numbers torn from their unit ("10 만 원"), common misspellings ("안되요", "할께요"), loops and stock phrases Whisper
//    hallucinates, stray Japanese/Chinese tokens, and the user's own dictionary (exact replacements, plus fuzzy matching of
//    names and terms so "컷다이엇" becomes "컷다이어트").
//  - cleanCaptionWords: leaves fillers ("어", "음", "이제" said alone) and stutters ("그 그러니까") out of the captions.
//  - emphasizeLines: marks the few key words of a video for a color (emtext.js markup), only where a line really has one.
//  - oddLines: lines that probably came out wrong, so they can be checked first.
import { normKo, findFillers, findStutters, wordsOfLines, LONE_PARTICLE_RE, UNIT_RE, similarity } from './textlogic.js';
import { parseEm, stripEm, hasEm, setEmRange } from './emtext.js';

// ---------- Hangul jamo similarity (for fuzzy dictionary matches) ----------
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ', JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
export function toJamo(s) {
  let out = '';
  for (const ch of String(s || '')) {
    const c = ch.charCodeAt(0) - 0xAC00;
    if (c >= 0 && c < 11172) { out += CHO[Math.floor(c / 588)] + JUNG[Math.floor((c % 588) / 28)]; const j = JONG[c % 28]; if (j !== ' ') out += j; }
    else out += ch.toLowerCase();
  }
  return out;
}
export const jamoSim = (a, b) => similarity(toJamo(a), toJamo(b));

// ---------- spelling: frequent misspellings that recognizers (and people) write; only unambiguous forms ----------
const SPELL = [
  [/안되요/g, '안돼요'], [/(^|[^가-힣])되요/g, '$1돼요'], [/됬/g, '됐'], [/어떻해/g, '어떡해'], [/몇일/g, '며칠'], [/왠만/g, '웬만'],
  [/금새/g, '금세'], [/오랫만/g, '오랜만'], [/희안하/g, '희한하'], [/어의없/g, '어이없'], [/역활/g, '역할'], [/일부로/g, '일부러'],
  [/설겆이/g, '설거지'], [/않하/g, '안 하'], [/않돼/g, '안 돼'], [/문안하/g, '무난하'],
  [/어떻게든지/g, '어떻게든'], [/할수(있|없)/g, '할 수 $1'], [/될수(있|없)/g, '될 수 $1'], [/볼수(있|없)/g, '볼 수 $1'], [/갈수(있|없)/g, '갈 수 $1'],
];
// "-ㄹ께(요)" → "-ㄹ게(요)": 할께요, 드릴께요, 갈께 (the syllable before 께 ends in ㄹ)
const hasRieul = ch => { const c = ch.charCodeAt(0) - 0xAC00; return c >= 0 && c < 11172 && c % 28 === 8; };
export function fixSpelling(text) {
  let t = String(text || ''); for (const [re, to] of SPELL) t = t.replace(re, to);
  return t.replace(/([가-힣])께(요)?(?=$|[^가-힣])/g, (m, a, yo) => (hasRieul(a) ? a + '게' + (yo || '') : m));
}

// ---------- user dictionary ----------
// One entry per line: "틀린말 => 바른말" (also -> or →) replaces exactly; a line with just a word/name is matched fuzzily.
export function parseDict(text) {
  const rules = [], terms = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    const m = line.split(/\s*(?:=>|->|→)\s*/);
    if (m.length >= 2 && m[0]) rules.push({ from: m[0], to: m.slice(1).join(' ') });
    else if (normKo(line).length >= 2) terms.push(line);
  }
  return { rules, terms };
}
const STEM_PARTICLE_RE = /(은|는|이|가|을|를|의|에|에서|에게|에는|에도|으로|로|와|과|도|만|까지|부터|처럼|보다|이랑|랑|이나|나|이에요|예요|입니다|이죠|죠|요)$/;
export function splitParticle(token) {
  const t = String(token || ''); const m = t.match(/^(.*?)([.,!?…~]*)$/); const body = m[1], punct = m[2];
  const p = body.match(STEM_PARTICLE_RE);
  if (p && body.length - p[0].length >= 2) return { stem: body.slice(0, body.length - p[0].length), tail: p[0] + punct };
  return { stem: body, tail: punct };
}

// ---------- recognizer artifacts ----------
const FOREIGN_RE = /[぀-ヿㇰ-ㇿЀ-ӿ]/;                       // kana, Cyrillic: never in a Korean transcript
const HAN_ONLY_RE = /^[一-鿿]+[.,!?]*$/;
const STOCK_RE = /^(MBC|KBS|SBS|JTBC|YTN)\s*뉴스|자막\s*(제공|제작|by)|한글\s*자막|subtitles?\s*by|시청자\s*여러분\s*감사합니다$/i;

// words: [{text, s, e}] -> corrected words (times kept; merged words span both)
export function correctWords(words, opts = {}) {
  const dict = opts.dict || { rules: [], terms: [] }; const lang = opts.lang || 'ko';
  let ws = words.map(w => ({ ...w, text: String(w.text || '').trim() })).filter(w => w.text);
  if (lang === 'ko') ws = ws.filter(w => !FOREIGN_RE.test(w.text) && !HAN_ONLY_RE.test(w.text));
  // loops: the same 1–4 word phrase three or more times in a row is a hallucination; keep it once
  for (let k = 1; k <= 4; k++) {
    const out = [];
    for (let i = 0; i < ws.length;) {
      const key = ws.slice(i, i + k).map(w => normKo(w.text)).join('|');
      let r = 1; while (key && i + (r + 1) * k <= ws.length && ws.slice(i + r * k, i + (r + 1) * k).map(w => normKo(w.text)).join('|') === key) r++;
      if (r >= 3 && normKo(key).length >= (k === 1 ? 2 : 3)) { out.push(...ws.slice(i, i + k)); i += r * k; } else { out.push(ws[i]); i++; }
    }
    ws = out;
  }
  // stock phrases (news sign-offs, subtitle credits) that Whisper invents over music or silence
  for (let i = 0; i < ws.length; i++) for (let k = Math.min(4, ws.length - i); k >= 1; k--) {
    const phrase = ws.slice(i, i + k).map(w => w.text).join(' ');
    if (STOCK_RE.test(phrase)) { ws.splice(i, k); i--; break; }
  }
  // a particle / polite ending split off its word, a unit split off its number: glue back when said without a pause
  const glued = [];
  for (const w of ws) {
    const p = glued[glued.length - 1]; const t = normKo(w.text);
    const close = p && w.s - p.e < 0.35;
    if (close && /[가-힣A-Za-z0-9]$/.test(normKo(p.text)) && LONE_PARTICLE_RE.test(t)) { p.text = p.text.replace(/[.,]$/, '') + w.text; p.e = w.e; continue; }
    if (close && /\d$/.test(p.text) && UNIT_RE.test(t) && t.length <= 4) { p.text += w.text; p.e = w.e; continue; }
    if (close && /^(짜리|쯤|씩|째)/.test(t) && t.length <= 4) { p.text = p.text.replace(/[.,]$/, '') + w.text; p.e = w.e; continue; }
    glued.push({ ...w });
  }
  ws = glued;
  for (const w of ws) w.text = fixSpelling(w.text);
  // exact dictionary rules (may span words: "컷 다이어트 => 컷다이어트")
  for (const r of dict.rules) ws = replacePhrase(ws, r.from, r.to);
  // fuzzy terms: 1–3 neighbouring words that read almost like a term become the term (its particle kept)
  for (const term of dict.terms) ws = fuzzyTerm(ws, term);
  return ws;
}
function replacePhrase(ws, from, to) {
  const target = normKo(from); if (!target) return ws; const out = [];
  for (let i = 0; i < ws.length; i++) {
    let done = false;
    for (let k = 1; k <= 4 && i + k <= ws.length && !done; k++) {
      const part = ws.slice(i, i + k); const joined = part.map(w => w.text).join(' ');
      if (normKo(joined) === target) { out.push({ ...part[0], text: to, e: part[k - 1].e }); i += k - 1; done = true; }
      else if (k === 1 && joined.includes(from)) { out.push({ ...part[0], text: joined.split(from).join(to) }); done = true; }
      else if (normKo(joined).startsWith(target) && k > 1 && normKo(part.slice(0, -1).map(w => w.text).join('')).length < target.length) {
        const { tail } = splitParticle(part[k - 1].text); if (normKo(joined) === target + normKo(tail)) { out.push({ ...part[0], text: to + tail, e: part[k - 1].e }); i += k - 1; done = true; }
      }
    }
    if (!done) out.push(ws[i]);
  }
  return out;
}
function fuzzyTerm(ws, term) {
  const T = normKo(term); const syl = [...T].length; if (syl < 2) return ws;
  const need = syl >= 4 ? 0.75 : syl === 3 ? 0.78 : 0.88;
  const out = [];
  for (let i = 0; i < ws.length; i++) {
    let best = null;
    for (let k = 1; k <= 3 && i + k <= ws.length; k++) {
      const part = ws.slice(i, i + k); if (k > 1 && part[k - 1].s - part[k - 2].e > 0.35) break;
      const { stem, tail } = splitParticle(part[k - 1].text);
      const body = normKo(part.slice(0, -1).map(w => w.text).join('') + stem); const n = [...body].length;
      if (Math.abs(n - syl) > 1 || body === T) { if (body === T) { best = null; break; } continue; }
      const sim = jamoSim(body, T); if (sim >= need && (!best || sim > best.sim)) best = { k, sim, tail };
    }
    if (best) { out.push({ ...ws[i], text: term + best.tail, e: ws[i + best.k - 1].e }); i += best.k - 1; } else out.push(ws[i]);
  }
  return out;
}

// ---------- captions without fillers and stutters ----------
// Removes fillers ("어", "음"; "이제/그/뭐" only when said apart, with a pause) and the first try of a stutter.
export function cleanCaptionWords(words) {
  const drop = new Set();
  const mark = c => { for (let i = 0; i < words.length; i++) if (words[i].s >= c.s - 0.02 && words[i].e <= c.e + 0.02) drop.add(i); };
  for (const c of findFillers(words)) if (c.confident || (c.e - c.s) >= 0.2) mark(c);
  for (const c of findStutters(words)) mark(c);
  return words.filter((_, i) => !drop.has(i));
}

// ---------- emphasis: the few key words worth a color ----------
const STRONG = /^(절대|반드시|무조건|금지|위험|주의|경고|최악|핵심|비밀|충격|폭망|망해|망합|실패)/;
const KEY = /^(중요|꼭|가장|제일|최고|최초|최대|최소|대박|필수|추천|무료|공짜|할인|꿀팁|팁|포인트|차이|결론|정답|해결|효과|성공|이유|방법|비법|노하우|함정|실수|진짜로|완벽|확실|신기|놀라|엄청난|미친|레전드|역대급|처음|결과|변화|비교|반전|소름)/;
const INTENSIFIER = /^(진짜|정말|완전|엄청|너무|되게|매우|아주|무척|굉장히|특히)$/;
const NUM_UNIT = /\d.*(배|%|퍼센트|만|억|천|원|위|등|kg|키로|년|개월|시간|분|초|배로)/;
const ENDING_ONLY = /(니다|어요|아요|해요|에요|예요|죠|네요|거든요|는데요|데요|고요|구요|다|요)[.?!~]*$/;
const level = env => { if (!env || !env.length) return null; const v = []; for (let i = 0; i < env.length; i += 2) if (env[i] > -60) v.push(env[i]); if (v.length < 20) return null; v.sort((a, b) => a - b); return { med: v[Math.floor(v.length * 0.6)], p90: v[Math.floor(v.length * 0.92)] }; };
function loudness(env, hop, s, e) { if (!env) return null; const i0 = Math.max(0, Math.floor(s / hop)), i1 = Math.min(env.length, Math.ceil(e / hop)); if (i1 <= i0) return null; let m = -100; for (let i = i0; i < i1; i++) if (env[i] > m) m = env[i]; return m; }
// Score each word of each line; the best word of a line becomes a candidate. Candidates are taken by score with spacing so
// emphasis stays rare: about one line in `every` at most, red only for the very strongest. Nothing is forced: a video
// without real key words gets no color. Lines that already carry markup (the user's own) are left alone.
export function emphasizeLines(lines, words = [], opts = {}) {
  const every = opts.every ?? 4, redEvery = opts.redEvery ?? 12, minYellow = opts.minYellow ?? 2.6, minRed = opts.minRed ?? 4.2;
  const env = opts.env, hop = opts.hop || 0.02; const lv = level(env);
  const cands = [];
  lines.forEach((l, li) => {
    if (hasEm(l.text)) return;
    const toks = String(l.text).split(/\s+/).filter(Boolean); if (!toks.length) return;
    const tw = wordsOfLines([l], words); const timed = tw.length === toks.length;
    let best = null;
    toks.forEach((tok, k) => {
      const { stem } = splitParticle(tok); const n = normKo(stem); if (n.length < 1) return;
      let sc = 0; let strong = false;
      if (STRONG.test(n)) { sc += 3.2; strong = true; } else if (KEY.test(n)) sc += 2.4;
      if (NUM_UNIT.test(n)) sc += 2.6; else if (/\d/.test(n)) sc += 1.4;
      if (/^[A-Z]{2,}$/.test(n)) sc += 0.8;
      if (k > 0 && INTENSIFIER.test(normKo(toks[k - 1]))) sc += 1.4;
      if (INTENSIFIER.test(n)) sc = Math.min(sc, 0.5);
      if (ENDING_ONLY.test(tok) && !/\d/.test(n) && !STRONG.test(n) && !KEY.test(n)) sc -= 1.5;
      if (n.length === 1 && !/\d/.test(n)) sc -= 1;
      if (lv && timed) { const L = loudness(env, hop, tw[k].s, tw[k].e); if (L != null && L > lv.med) sc += Math.min(1.6, Math.max(0, (L - lv.med) / Math.max(3, lv.p90 - lv.med)) * 1.6); }
      if (sc > 0 && (!best || sc > best.sc)) best = { sc, k, strong, stem };
    });
    if (best && best.sc >= minYellow) cands.push({ li, ...best });
  });
  cands.sort((a, b) => b.sc - a.sc);
  const taken = [], redTaken = [];
  const out = lines.map(l => ({ ...l }));
  for (const c of cands) {
    if (taken.some(t => Math.abs(t - c.li) < every)) continue;
    const red = c.sc >= minRed && (c.strong || c.sc >= minRed + 1) && !redTaken.some(t => Math.abs(t - c.li) < redEvery);
    taken.push(c.li); if (red) redTaken.push(c.li);
    const l = out[c.li]; const plain = stripEm(l.text); const toks = plain.split(' ');
    let pos = 0; for (let k = 0; k < c.k; k++) pos += toks[k].length + 1;
    l.text = setEmRange(plain, pos, pos + c.stem.length, red ? 2 : 1); l.em = true;
  }
  return out;
}
export const clearEmphasis = lines => lines.map(l => (hasEm(l.text) ? { ...l, text: stripEm(l.text) } : l));

// ---------- lines that probably came out wrong ----------
export function oddReason(l) {
  const t = stripEm(l.text); const n = normKo(t); const dur = Math.max(0.01, l.e - l.s);
  if (!n) return '';
  if (FOREIGN_RE.test(t)) return '다른 나라 글자가 섞여 있음';
  if (/(.)\1{3,}/.test(n)) return '같은 글자가 계속 반복됨';
  if (n.length / dur > 16) return '말보다 글자가 너무 많음 (잘못 들었을 수 있음)';
  if (dur > 3.5 && n.length <= 3) return '말에 비해 글자가 너무 적음 (빠진 말이 있을 수 있음)';
  const toks = t.split(/\s+/).filter(Boolean); let run = 0, maxRun = 0;
  for (const x of toks) { if (normKo(x).length === 1 && !/^[\d]$/.test(normKo(x))) run++; else run = 0; maxRun = Math.max(maxRun, run); }
  if (maxRun >= 3) return '한 글자 단어가 이어짐 (말이 끊겨 인식됐을 수 있음)';
  if (/[a-z]{4,}/i.test(n) && /[가-힣]/.test(n) && !/[A-Z]{2}/.test(t) && /[a-z]{4,}[가-힣]/i.test(n)) return '영어와 한글이 붙어 있음';
  return '';
}
export function oddLines(lines) { const out = []; lines.forEach((l, i) => { const r = oddReason(l); if (r) out.push({ i, reason: r }); }); return out; }
