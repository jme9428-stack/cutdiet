// Keyword emphasis markup inside caption / text-overlay text. Pure, shared by the browser, the Pro engine and the tests.
//   *단어*   → emphasis 1 (yellow by default)
//   **단어** → emphasis 2 (red by default, for the few really strong points)
// The markers never reach an SRT file or a character count; unbalanced markers are shown as plain text.
export const EM_RE = /\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*/g;

// "핵심은 *세 가지*" -> [{t:'핵심은 ', em:0}, {t:'세 가지', em:1}]
export function parseEm(text) {
  const s = String(text || ''); const out = []; let last = 0; EM_RE.lastIndex = 0; let m;
  while ((m = EM_RE.exec(s))) {
    if (m.index > last) out.push({ t: s.slice(last, m.index), em: 0 });
    out.push({ t: m[1] != null ? m[1] : m[2], em: m[1] != null ? 2 : 1 });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: s.slice(last), em: 0 });
  return out.length ? out : [{ t: '', em: 0 }];
}
export function stripEm(text) { return parseEm(text).map(p => p.t).join('').replace(/\*/g, ''); }
export function hasEm(text) { EM_RE.lastIndex = 0; return EM_RE.test(String(text || '')); }
// remove stray markers that no longer pair up (e.g. after the user deleted half of "*단어*")
export function balanceEm(text) { return parseEm(text).map(p => (p.em === 2 ? `**${p.t}**` : p.em === 1 ? `*${p.t}*` : p.t.replace(/\*/g, ''))).join(''); }
// Characters on screen, spaces included (the usual Korean YouTube caption rule: 12–16 per caption)
export function capChars(text) { return [...stripEm(text).trim()].length; }

// Wrap [a, b) of the PLAIN text (positions without markers) in emphasis `level` (0 = take emphasis away).
// Works on the visible text so a UI can pass the selection of an input that shows the raw markup: see emRangeFromRaw.
export function setEmRange(text, a, b, level) {
  const segs = parseEm(text); const chars = [];
  for (const p of segs) for (const ch of p.t) chars.push({ ch, em: p.em });
  a = Math.max(0, Math.min(chars.length, a)); b = Math.max(a, Math.min(chars.length, b));
  // never start/end an emphasis on a space
  while (a < b && chars[a].ch === ' ') a++; while (b > a && chars[b - 1].ch === ' ') b--;
  for (let i = a; i < b; i++) chars[i].em = level;
  // a space stays inside an emphasis only between two emphasized characters of the same level ("*세 가지*")
  for (let i = 0; i < chars.length; i++) if (chars[i].ch === ' ') {
    let p = i - 1; while (p >= 0 && chars[p].ch === ' ') p--; let q = i + 1; while (q < chars.length && chars[q].ch === ' ') q++;
    chars[i].em = p >= 0 && q < chars.length && chars[p].em && chars[p].em === chars[q].em ? chars[p].em : 0;
  }
  let out = ''; let cur = 0; let buf = '';
  const flush = () => { if (!buf) return; out += cur === 2 ? `**${buf}**` : cur === 1 ? `*${buf}*` : buf; buf = ''; };
  for (const c of chars) { if (c.em !== cur) { flush(); cur = c.em; } buf += c.ch; }
  flush();
  return out;
}
// Map a selection in the raw (marked-up) string to positions in the plain text
export function emRangeFromRaw(raw, a, b) {
  const plainPos = i => stripEm(String(raw || '').slice(0, i)).length; // stray markers in a cut-off prefix are dropped too
  return [plainPos(a), plainPos(b)];
}
// The word (space-separated) around a plain-text position, for "emphasize the word at the cursor"
export function wordAt(plain, pos) {
  const s = String(plain || ''); let a = Math.min(pos, s.length), b = a;
  while (a > 0 && s[a - 1] !== ' ') a--; while (b < s.length && s[b] !== ' ') b++;
  return [a, b];
}
