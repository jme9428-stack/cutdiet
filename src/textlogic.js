// Pure text/timing helpers for the AI 자막·NG tab. No DOM access; unit-tested in tests/test_logic.mjs.
import { stripEm, capChars, balanceEm } from './emtext.js';
export { capChars };

const PUNCT_RE = /[\s.,!?…~"'“”‘’()\[\]{}<>:;·\-–—*]/g; // '*' = emphasis markup (emtext.js), never part of a word
export function normKo(s) { return String(s || '').replace(PUNCT_RE, ''); }

export function levenshtein(a, b) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = new Array(b.length + 1); for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
export function similarity(a, b) { const n = Math.max(a.length, b.length); return n ? 1 - levenshtein(a, b) / n : 1; }

// chunks from transformers.js: [{text, timestamp:[s, e|null]}] -> words [{text, s, e}]
export function wordsFromChunks(chunks, duration = Infinity) {
  const words = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]; const text = String(c.text || '').trim(); if (!text) continue;
    let s = Number(c.timestamp && c.timestamp[0]); let e = c.timestamp && c.timestamp[1];
    if (!isFinite(s)) s = words.length ? words[words.length - 1].e : 0;
    if (e == null || !isFinite(Number(e))) { const next = chunks.slice(i + 1).find(x => x.timestamp && isFinite(Number(x.timestamp[0]))); e = next ? Number(next.timestamp[0]) : s + 0.3; }
    e = Number(e); if (e <= s) e = s + 0.05;
    if (s >= duration) continue; // Whisper sometimes emits text past the end of the audio
    if (e > duration) e = duration;
    words.push({ text, s, e });
  }
  return words;
}

// Drop words placed where the loudness analysis found no speech (Whisper hallucinates phrases in silence)
export function dropSilentWords(words, env, hop, threshold) {
  if (!env || !env.length) return words;
  return words.filter(w => {
    const i0 = Math.max(0, Math.floor((w.s - 0.15) / hop)), i1 = Math.min(env.length, Math.ceil((Math.max(w.e, w.s + 0.1) + 0.15) / hop));
    for (let i = i0; i < i1; i++) if (env[i] > threshold) return true;
    return false;
  });
}

const SENT_END_RE = /[.?!…]$|[다요죠까네][.?!]?$/;
// Caption lines that read naturally. Every gap between two words gets a score: a pause, a sentence ending, a comma,
// a Korean connective ending (-고, -서, -는데, -지만, -니까, -면 …) or a particle make good places to break; breaking right
// after a modifier ("이런 | 스틱", "가장 | 스탠다드한") is bad. A small dynamic program then picks the breaks so each line
// stays within maxChars / maxDur, sentences end lines, and lines come out full instead of being cut mid-phrase.
const ENDING_RE = /([다요죠까네])[.?!~]*$|[.?!…]$/;
const CONNECT_RE = /(고|며|면|서|는데|은데|던데|지만|니까|니깐|으니|어서|아서|해서|도록|려고|면서|다가|거나|든지|더니|듯이|자마자|구요|고요|는데요|거든요)[,.]?$/;
const PARTICLE_RE = /(은|는|이|가|을|를|에서|에게|에는|으로|로|와|과|도|만|까지|부터|처럼|보다|한테|께서|이랑|랑)[,]?$/;
const CONJ_RE = /^(그리고|그래서|그런데|근데|그러면|그럼|하지만|그러니까|그니까|그러다가|그래도|또는|혹은|또|자|및)$/;
const POLITE_END_RE = /(니다|[아어에여]요|죠|네요|군요|거든요|데요|고요|구요|세요)[.?!~]*$/;
// dependent nouns can't start a line: "작은 | 것을", "느껴질 | 때가", "할 | 수가"
const DEP_NOUN_RE = /^(것|거|수|때|줄|적|뿐|듯|만큼|데|건|걸|게)(이|을|를|은|는|가|도|에|야|만|에는|이나|이에요|예요|에요|입니다|이죠|죠|요)?[.,?!]*$/;
export const LONE_PARTICLE_RE = /^(은|는|을|를|의|에|에서|에게|에는|에도|한테|께|께서|으로|으로는|로는|처럼|까지|부터|보다|이랑|랑|요|이에요|예요|입니다|이죠|이다)$/;
export const UNIT_RE = /^(개|명|원|만|억|천|백|번|번째|가지|살|분|초|시간|일|주|달|개월|월|년|층|배|퍼센트|위|등|회|장|권|대|키로|킬로|km|kg|cm|mm|g|m|%)/;
const MODIFIER_RE = /^(이|그|저|이런|그런|저런|요런|어떤|무슨|한|두|세|네|몇|그냥|좀|더|덜|아주|정말|진짜|너무|매우|제일|가장|꽤|안|못|잘|다|모든|각|여러|새|헌|첫)$/;
export function breakScore(w, next) {
  const t = String(w.text || '').trim(); let s = 0;
  if (next) s += Math.min(6, Math.max(0, next.s - w.e) * 8); // a pause of 0.5 s ≈ a sentence ending
  const gap = next ? next.s - w.e : 1;
  // "…입니다." ends a sentence; a bare "-다/-요" without a period only when a pause follows ("연습하다 보면" goes on)
  // a polite ending (-습니다, -어요, -죠 …) ends a sentence even when the recognizer left the period out and no pause follows
  if (/[.?!…]$/.test(t) || (ENDING_RE.test(t) && gap >= 0.3)) s += 7;
  else if (POLITE_END_RE.test(t)) s += 5;
  else if (ENDING_RE.test(t)) s += 1;
  else if (/,$/.test(t)) s += 3;
  else if (CONNECT_RE.test(t)) s += 3;
  else if (PARTICLE_RE.test(t)) s += 1.2;
  if (MODIFIER_RE.test(normKo(t))) s -= 6;
  if (next && DEP_NOUN_RE.test(String(next.text || '').trim())) s -= 6;
  if (CONJ_RE.test(normKo(t))) s -= 5;                          // "그리고 |" — a conjunction opens the next line
  else if (next && CONJ_RE.test(normKo(String(next.text || '').trim()))) s += 2;
  if (/(는|은|ㄴ|던|던가|한|할|될|된)$/.test(normKo(t)) && !PARTICLE_RE.test(t) && !ENDING_RE.test(t)) s -= 1; // likely "…하는 | 사람"
  if (next) {
    const nt = normKo(String(next.text || ''));
    if (LONE_PARTICLE_RE.test(nt)) s -= 10;                       // "사과 | 를" — a particle belongs to its word
    if (/\d$/.test(normKo(t)) && UNIT_RE.test(nt)) s -= 8;         // "10 | 만 원", "3 | 개"
    if (/지$/.test(normKo(t)) && /^(마|말|않|못|안)/.test(nt)) s -= 8;  // "하지 | 마세요", "되지 | 않아요"
    else if (/(어|아|여|해|워|와|고|게|려|러)$/.test(normKo(t)) && /^(주|줘|줬|드리|드릴|드려|드렸|보|봐|봤|볼|있|없|싶|버리|버려|버렸|놓|놨|두|둬|계시|계세)/.test(nt)) s -= 6; // "알려 | 드릴게요", "하고 | 있어요"
    else if (/(ㄹ|을|를|할|될|볼|갈|올|줄|살|알|쓸|먹을|만들)$/.test(normKo(t)) && /^(수|줄|때|것|거|뻔|리)/.test(nt)) s -= 6;
  }
  return s;
}
const joinWords = ws => ws.reduce((acc, w) => acc + (acc && needsSpace(acc, w.text.trim()) ? ' ' : '') + w.text.trim(), '');
// Caption rules (Korean YouTube practice): one line of 12–16 characters counting spaces, on screen 1.2–2 s (3 s at most),
// one message per caption (a sentence ending closes the caption), never cut between a word and its particle or after a
// modifier, start exactly when the voice starts, and stay long enough to be read.
export const CAPTION_CHARS = 16;      // max characters per caption, spaces included
export const CAPTION_MIN_CHARS = 12;  // a caption shorter than this is fine only at a sentence end or before a pause
export const CAPTION_CPS = 10;        // reading speed (characters per second, spaces included)
export const CAPTION_MIN_DUR = 1.2, CAPTION_TARGET_DUR = 2, CAPTION_MAX_DUR = 3;
// Older width rule (Netflix: Hangul 1, Latin/space 0.5), still used to size text on screen
const WIDE_RE = /[ᄀ-ᇿ㄰-㆏가-힯぀-ヿ一-鿿＀-￯]/;
export function captionWidth(text) { let n = 0; for (const ch of stripEm(text)) n += WIDE_RE.test(ch) ? 1 : 0.5; return n; }
const SENT_DONE_RE = /[.?!…]$/;
export function buildCaptionLines(words, opts = {}) {
  const maxChars = opts.maxChars ?? CAPTION_CHARS, minChars = opts.minChars ?? Math.min(CAPTION_MIN_CHARS, Math.round(maxChars * 0.75));
  const maxDur = opts.maxDur ?? CAPTION_MAX_DUR, targetDur = opts.targetDur ?? CAPTION_TARGET_DUR, maxGap = opts.maxGap ?? 0.9;
  const target = opts.target ?? Math.round((minChars + maxChars) / 2);
  const ws = words.filter(w => normKo(w.text)); const n = ws.length; if (!n) return [];
  const score = ws.map((w, i) => breakScore(w, ws[i + 1]));
  const len = ws.map(w => capChars(w.text.trim()));
  // best[i] = lowest cost to lay out words[0..i) ; line = words[j..i)
  const best = new Float64Array(n + 1).fill(Infinity), from = new Int32Array(n + 1); best[0] = 0;
  for (let i = 1; i <= n; i++) {
    let chars = 0;
    for (let j = i - 1; j >= 0; j--) {
      chars += len[j] + (j < i - 1 ? 1 : 0);
      const dur = ws[i - 1].e - ws[j].s; const single = j === i - 1;
      if (!single && ws[j + 1].s - ws[j].e > maxGap) break;                        // a long pause always ends a caption
      if (!single && (chars > maxChars + 4 || dur > maxDur * 1.5)) break;           // one line, readable: it has to fit
      let c = best[j];
      if (chars > maxChars) c += Math.pow(chars - maxChars, 2) * 3;                 // too long for one line
      if (dur > maxDur) c += (dur - maxDur) * 10; else if (dur > targetDur) c += (dur - targetDur) * 1.5;
      c += 1 + Math.abs(chars - target) * 0.08;                                     // fewer, fuller captions
      const last = ws[i - 1], next = ws[i]; const pauseAfter = next ? next.s - last.e : 1;
      const ended = SENT_DONE_RE.test(last.text.trim()) || score[i - 1] >= 5 || pauseAfter >= 0.5 || i === n;
      // short scraps flicker by; a short sentence on its own is fine (one message per caption)
      if (chars < minChars) c += (minChars - chars) * (ended ? 0.15 : 0.6) + (chars <= 4 ? (ended ? 1.5 : 4) : 0);
      const show = Math.min(next ? next.s : Infinity, last.e + 1) - ws[j].s;          // how long it can stay up (finishLines)
      if (show < CAPTION_MIN_DUR) c += (CAPTION_MIN_DUR - show) * (ended ? 3 : 10);      // gone before it can be read
      for (let k = j; k < i - 1; k++) { if (score[k] >= 5) c += 12; else if (score[k] >= 3) c += 4; else if (ws[k + 1].s - ws[k].e > 0.6) c += 3; } // two messages in one caption
      if (i < n) c -= score[i - 1];                                                 // a good place to break
      if (c < best[i]) { best[i] = c; from[i] = j; }
    }
    if (best[i] === Infinity) { best[i] = best[i - 1] + 10; from[i] = i - 1; }
  }
  const lines = []; for (let i = n; i > 0; i = from[i]) { const part = ws.slice(from[i], i); lines.push({ s: part[0].s, e: part[part.length - 1].e, text: balanceEm(joinWords(part)) }); }
  return finishLines(lines.reverse(), opts);
}
// Subtitle conventions on finished lines: no period or comma at the end of a line (? and ! stay); each line stays up
// long enough to read (CAPTION_MIN_DUR, CAPTION_CPS) by borrowing the silence after it, never overlapping the next line
// and never past CAPTION_MAX_DUR unless the voice itself runs longer; a gap under 0.3 s is closed so captions don't flicker.
export function finishLines(lines, { cps = CAPTION_CPS, minDur = CAPTION_MIN_DUR, maxDur = CAPTION_MAX_DUR } = {}) {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], next = lines[i + 1];
    l.text = l.text.replace(/\s*[.,]+(\**)$/, '$1');
    const want = Math.min(Math.max(minDur, capChars(l.text) / cps), Math.max(maxDur, l.e - l.s));
    if (l.e - l.s < want) l.e = Math.max(l.e, Math.min(l.s + want, next ? next.s : Infinity));
    if (next && next.s > l.e && next.s - l.e < 0.3) l.e = next.s;
  }
  return lines;
}
// Word timings for caption lines: the recognized words where a line is untouched, otherwise spread over the line by length
export function wordsOfLines(lines, recognized = []) {
  const out = [];
  for (const l of lines) {
    const inside = recognized.filter(w => w.s >= l.s - 0.05 && w.s < l.e);
    if (!l.edited && inside.length && normKo(inside.map(w => w.text).join('')) === normKo(l.text)) { out.push(...inside); continue; }
    const toks = String(l.text || '').trim().split(/\s+/).filter(Boolean); const total = toks.reduce((t, x) => t + normKo(x).length + 1, 0) || 1; let t = l.s;
    for (const x of toks) { const d = (l.e - l.s) * (normKo(x).length + 1) / total; out.push({ text: x, s: t, e: t + d * 0.92 }); t += d; }
  }
  return out;
}
// Re-split existing captions (possibly hand-edited) into natural lines
// (a new line counts as hand-edited only where it overlaps a line that was, so untouched lines keep the recognized word times)
export function resplitLines(lines, recognized = [], opts = {}) { return buildCaptionLines(wordsOfLines(lines, recognized), opts).map(l => ({ ...l, edited: lines.some(o => o.edited && o.s < l.e && o.e > l.s) })); }
// Split one caption at time t at the most natural word boundary near t -> [first, second] (or null if it can't be split)
export function splitLineAt(line, t, recognized = []) {
  const ws = wordsOfLines([line], recognized); if (ws.length < 2) return null;
  let bestK = -1, bestC = Infinity;
  for (let k = 0; k < ws.length - 1; k++) { const cut = (ws[k].e + ws[k + 1].s) / 2; const c = Math.abs(cut - t) * 4 - breakScore(ws[k], ws[k + 1]) * 0.25; if (c < bestC) { bestC = c; bestK = k; } }
  const a = ws.slice(0, bestK + 1), b = ws.slice(bestK + 1); const cut = Math.min(Math.max(t, line.s + 0.1), line.e - 0.1);
  return [{ s: line.s, e: cut, text: joinWords(a), edited: true }, { s: cut, e: line.e, text: joinWords(b), edited: true }];
}
function needsSpace(prev, next) { return !/\s$/.test(prev) && !/^[.,!?…]/.test(next); }

// Sentences for repeat detection: split on sentence end or gaps > 0.7 s
export function buildSentences(words, maxGap = 0.7) {
  const out = []; let cur = null;
  const flush = () => { if (cur && normKo(cur.text).length) out.push({ s: cur.s, e: cur.e, text: cur.text.trim() }); cur = null; };
  for (const w of words) {
    if (cur && w.s - cur.e > maxGap) flush();
    if (!cur) cur = { s: w.s, e: w.e, text: w.text }; else { cur.text += ' ' + w.text; cur.e = w.e; }
    if (SENT_END_RE.test(w.text) && normKo(cur.text).length >= 4) flush();
  }
  flush();
  return out;
}

export function srtTime(sec) { sec = Math.max(0, sec); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60), ms = Math.round((sec - Math.floor(sec)) * 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`; }
// mapT maps source seconds -> output seconds (identity for source-time SRT). Lines that collapse (cut away) are dropped.
export function buildSRT(lines, mapT = t => t, minDur = 0.15) {
  const out = []; let n = 0; let lastEnd = 0;
  for (const l of lines) {
    let s = mapT(l.s), e = mapT(l.e); if (e - s < minDur) continue;
    if (s < lastEnd) s = lastEnd; if (e - s < minDur) continue;
    n++; out.push(`${n}\n${srtTime(s)} --> ${srtTime(e)}\n${stripEm(l.text)}\n`); lastEnd = e;
  }
  return out.join('\n');
}

const FILLER_HIGH = new Set(['어', '음', '으음', '어어', '음음', '에', '흠', '어음', '응', '엄', '어우']);
const FILLER_LOW = new Set(['그', '저', '뭐', '이제', '약간', '막', '좀', '자']);
export function findFillers(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]; const t = normKo(w.text); if (!t || t.length > 2) continue;
    const prevGap = i > 0 ? w.s - words[i - 1].e : 0, nextGap = i < words.length - 1 ? words[i + 1].s - w.e : 1;
    if (FILLER_HIGH.has(t)) out.push({ kind: 'filler', s: w.s, e: w.e, text: w.text.trim(), confident: true });
    else if (FILLER_LOW.has(t) && (prevGap > 0.25 || nextGap > 0.25) && (w.e - w.s) > 0.12) out.push({ kind: 'filler', s: w.s, e: w.e, text: w.text.trim(), confident: false });
  }
  return out;
}

// Repeated sentence = retake: the EARLIER one is the NG candidate
export function findRepeats(words, opts = {}) {
  const sents = buildSentences(words); const out = []; const minLen = opts.minLen ?? 4;
  for (let i = 0; i < sents.length; i++) {
    const a = sents[i]; const na = normKo(a.text); if (na.length < minLen || a.e - a.s < 0.8) continue;
    for (let k = 1; k <= 2 && i + k < sents.length; k++) {
      const b = sents[i + k]; const nb = normKo(b.text); if (nb.length < minLen) continue;
      const sim = similarity(na, nb);
      const head = na.slice(0, Math.min(6, na.length)); const prefix = na.length >= 6 && nb.startsWith(head);
      if (sim >= 0.6 || (prefix && sim >= 0.4)) { out.push({ kind: 'repeat', s: a.s, e: Math.min(a.e, b.s), text: a.text, pair: b.text, confident: sim >= 0.75, sim: Math.round(sim * 100) / 100 }); break; }
    }
  }
  return out;
}

// Stutters (말 버벅임): "그 그러니까", "저 저는", "그 그", a cut-off "그러-", or a 2–3 word phrase said twice in a row.
// The FIRST attempt is the candidate; the clean retry stays.
export function findStutters(words, maxGap = 0.6) {
  const out = []; let skipTo = -1;
  const push = (i0, i1, pair, confident) => { out.push({ kind: 'stutter', s: words[i0].s, e: words[i1].e, text: words.slice(i0, i1 + 1).map(w => w.text.trim()).join(' '), pair, confident }); skipTo = i1; };
  for (let i = 0; i < words.length - 1; i++) {
    if (i <= skipTo) continue;
    const a = words[i], b = words[i + 1]; if (b.s - a.e > maxGap) continue;
    const na = normKo(a.text), nb = normKo(b.text); if (!na || !nb) continue;
    // 2–3 word phrase repeated right away: "그래서 제가 그래서 제가"
    let phrase = false;
    for (let k = 3; k >= 2 && !phrase; k--) {
      if (i + 2 * k > words.length) continue;
      const A = words.slice(i, i + k), B = words.slice(i + k, i + 2 * k);
      if (B[0].s - A[k - 1].e > maxGap) continue;
      const ja = A.map(w => normKo(w.text)).join(''), jb = B.map(w => normKo(w.text)).join('');
      if (ja.length >= 3 && ja === jb) { push(i, i + k - 1, B.map(w => w.text.trim()).join(' '), true); phrase = true; }
    }
    if (phrase) continue;
    if (/[-–—~]$/.test(a.text.trim()) && na.length <= 4) { push(i, i, b.text.trim(), true); continue; } // cut-off fragment "그러-"
    if (na === nb && na.length <= 3) { push(i, i, b.text.trim(), na.length === 1); continue; } // "그 그", "제가 제가" ("많이 많이" can be on purpose)
    if (na.length <= 2 && nb.length > na.length && nb.startsWith(na)) { push(i, i, b.text.trim(), na.length === 1 || b.s - a.e < 0.3); continue; } // "그 그러니까", "저 저는"
  }
  return out;
}

// Loud stretches between recognized words: Whisper usually drops "어…", "음…" and mumbles, leaving a voiced gap.
export function findMumbles(words, env, hop, threshold, opts = {}) {
  if (!env || !env.length || words.length < 2) return [];
  const minGap = opts.minGap ?? 0.35, minVoiced = opts.minVoiced ?? 0.22; const out = [];
  for (let i = 0; i < words.length - 1; i++) {
    const s = words[i].e + 0.04, e = words[i + 1].s - 0.04; if (e - s < minGap) continue;
    const i0 = Math.max(0, Math.floor(s / hop)), i1 = Math.min(env.length, Math.ceil(e / hop)); let loud = 0;
    for (let k = i0; k < i1; k++) if (env[k] > threshold) loud++;
    const voiced = loud * hop; if (voiced >= minVoiced && loud / Math.max(1, i1 - i0) >= 0.45) out.push({ kind: 'mumble', s, e, text: '(인식되지 않은 소리 · 어/음 추정)', pair: words[i + 1].text.trim(), confident: false });
  }
  return out;
}

// Take removed words out of the caption text too, so a burned-in caption doesn't show "어" or "그 그러니까" after the cut.
// Line-sized removals (repeat NG, mumble) drop lines that lie entirely inside the span.
export function stripFromLines(lines, cands) {
  let out = lines.map(l => ({ ...l }));
  for (const c of cands) {
    if (c.kind === 'filler' || c.kind === 'stutter') {
      const l = out.find(l => l.s <= c.s + 0.08 && l.e >= c.e - 0.08); if (!l) continue;
      const toks = l.text.split(/\s+/), want = c.text.split(/\s+/).map(normKo).filter(Boolean); if (!want.length) continue;
      for (let i = 0; i + want.length <= toks.length; i++) {
        if (want.every((w, k) => normKo(toks[i + k]) === w)) { toks.splice(i, want.length); l.text = toks.join(' ').trim(); break; }
      }
    } else out = out.filter(l => !(l.s >= c.s - 0.1 && (l.e <= c.e + 0.1 || Math.min(l.e, c.e) - l.s >= 0.6 * (l.e - l.s)))); // lines may run a little past the words (finishLines)
  }
  return out.filter(l => normKo(l.text).length);
}

// SRT / WebVTT -> [{s, e, text}]
export function parseSRT(text) {
  const toSec = t => { const m = String(t).trim().match(/^(?:(\d+):)?(\d+):(\d+)[,.](\d{1,3})$/); return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN; };
  const out = [];
  for (const block of String(text || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const rows = block.split('\n').map(r => r.trim()).filter(Boolean); const ti = rows.findIndex(r => r.includes('-->')); if (ti < 0) continue;
    const [a, b] = rows[ti].split('-->'); const s = toSec(a), e = toSec(String(b).trim().split(/\s+/)[0]);
    const body = rows.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (isFinite(s) && isFinite(e) && e > s && body) out.push({ s, e, text: body });
  }
  return out.sort((x, y) => x.s - y.s);
}

// Without a transcript: short sounds standing alone between two removed pauses ("어…", "음…", a cut-off word)
export function findShortBursts(segments, opts = {}) {
  const minLen = opts.minLen ?? 0.12, maxLen = opts.maxLen ?? 0.75, minGap = opts.minGap ?? 0.3; const out = [];
  for (let i = 1; i < segments.length - 1; i++) {
    const g = segments[i], a = segments[i - 1], b = segments[i + 1]; const d = g.e - g.s;
    if (!g.keep || a.keep || b.keep || d < minLen || d > maxLen || a.e - a.s < minGap || b.e - b.s < minGap) continue;
    out.push({ kind: 'short', s: g.s, e: g.e, text: '(짧게 끊긴 소리 · 어/음 추정)', confident: false });
  }
  return out;
}

// Merge overlapping/adjacent candidate spans with padding
export function mergeSpans(cands, pad = 0.04) {
  const spans = cands.map(c => ({ s: Math.max(0, c.s - pad), e: c.e + pad })).sort((a, b) => a.s - b.s); const out = [];
  for (const sp of spans) { const last = out[out.length - 1]; if (last && sp.s <= last.e + 0.01) last.e = Math.max(last.e, sp.e); else out.push({ ...sp }); }
  return out;
}

// Linear-interpolation resampler accumulating mono audio into a 16 kHz Float32Array
export function resampleInto(target, targetSr, chans, srcSr, t0) {
  const len = chans[0].length; const start = Math.max(0, Math.ceil(t0 * targetSr)); const end = Math.min(target.length, Math.floor((t0 + (len - 1) / srcSr) * targetSr));
  const nch = chans.length;
  for (let i = start; i <= end; i++) {
    const pos = (i / targetSr - t0) * srcSr; const j = Math.floor(pos); const f = pos - j; if (j < 0 || j + 1 >= len) { if (j >= 0 && j < len) { let v = 0; for (let c = 0; c < nch; c++) v += chans[c][j]; target[i] = v / nch; } continue; }
    let v = 0; for (let c = 0; c < nch; c++) v += chans[c][j] + (chans[c][j + 1] - chans[c][j]) * f; target[i] = v / nch;
  }
  return end;
}

// After transcription: stretches with no words that the loudness cut left in (room noise, breathing, a fan, music just
// above the threshold). [prev word end + pad, next word start - pad] where it is still kept and at least minGap long.
// Confident (pre-checked) only where the audio there is mostly quiet; a loud stretch may be speech Whisper skipped.
export function findSpeechGaps(words, segments, env, hop, threshold, opts = {}) {
  const minGap = opts.minGap ?? 1.0, pad = opts.pad ?? 0.2; const dur = opts.duration ?? (segments.length ? segments[segments.length - 1].e : 0);
  const ws = words.filter(w => normKo(w.text)); if (!ws.length) return [];
  const kept = segments.filter(g => g.keep); const out = [];
  for (let i = 0; i <= ws.length; i++) {
    const a = (i === 0 ? 0 : ws[i - 1].e + pad), b = (i === ws.length ? dur : ws[i].s - pad);
    if (b - a < minGap - (i === 0 || i === ws.length ? pad : 2 * pad)) continue;
    for (const g of kept) {
      const s = Math.max(a, g.s), e = Math.min(b, g.e); if (e - s < 0.5) continue;
      let loud = 0, n = 0; if (env) { const i0 = Math.max(0, Math.floor(s / hop)), i1 = Math.min(env.length, Math.ceil(e / hop)); for (let k = i0; k < i1; k++) { n++; if (env[k] > threshold) loud++; } }
      const frac = n ? loud / n : 0;
      out.push({ kind: 'gap', s, e, text: frac < 0.35 ? `(말 없는 구간 ${(e - s).toFixed(1)}초)` : `(말 없음 · 소리 있음 — 음악·잡음이거나 인식 못 한 말일 수 있음)`, confident: frac < 0.35 && e - s >= 0.8 });
    }
  }
  return out;
}
