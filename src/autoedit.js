// Automatic sound effects and zooms, placed the way popular Korean YouTube channels use them. Pure; tested in tests/test_captions.mjs.
// Where they go:
//   - a red key word (**word**) → "쿵" + punch zoom on the word; a yellow key word (*word*) → "반짝"/"뿅" (no zoom unless "많이")
//   - a list item ("첫 번째", "두 번째", "마지막으로") → "띵"
//   - a surprise/twist word ("반전", "충격", "헐", "대박") → "띠용" (fun style) or "쿵"
//   - a new topic after a long cut ("자, 이제…", "그럼…") → "휙" + a short zoom-out
//   - a long take with no other movement → slow push-in, so a talking head doesn't sit still
// Effects keep their distance on the OUTPUT timeline (what the viewer sees), so they stay rare: nothing is forced, and a
// video without such moments gets few or none. Everything placed here is marked auto: true and can be removed in one go.
import { keepRanges, outTime } from './cutlogic.js';
import { parseEm, stripEm } from './emtext.js';
import { normKo, wordsOfLines } from './textlogic.js';

export const AUTO_STYLES = {
  info: { label: '정보·강의 (차분하게)', red: 'thud', yellow: 'sparkle', list: 'ding', twist: 'thud', topic: 'whoosh', punch: 1.15, push: 1.06, gapMul: 1.3 },
  fun: { label: '예능·리액션 (다이나믹하게)', red: 'thud', yellow: 'pop', list: 'dingdong', twist: 'boing', topic: 'whoosh', punch: 1.22, push: 1.08, gapMul: 0.75 },
  vlog: { label: '브이로그·일상 (가볍게)', red: 'pop', yellow: 'sparkle', list: 'click', twist: 'boing', topic: 'whoosh', punch: 1.1, push: 1.05, gapMul: 1.1 },
};
export const AUTO_DENSITY = { low: { label: '적게', sfxGap: 18, zoomGap: 14, pushMin: 14 }, mid: { label: '보통', sfxGap: 9, zoomGap: 7, pushMin: 9 }, high: { label: '많이', sfxGap: 5, zoomGap: 4, pushMin: 6 } };
const VOL = { thud: 0.55, sparkle: 0.4, pop: 0.5, ding: 0.42, dingdong: 0.45, click: 0.5, boing: 0.45, whoosh: 0.42 };
const LIST_RE = /^(첫\s*번째|첫째|두\s*번째|둘째|세\s*번째|셋째|네\s*번째|넷째|다섯\s*번째|마지막으로|마지막|[1-9]\s*번(째)?|[1-9]\s*위|[1-9]\s*단계|step\s*[1-9])/i;
const TWIST_RE = /(반전|충격|헐|대박|소름|미쳤|말도 안|레전드|역대급)/;
const TOPIC_RE = /^(자|자\s*그럼|그럼|그러면|이제|다음으로|다음은|그래서|본론|정리하면|결론적으로|요약하면)(?=[\s,.!]|$)/;

// lines: captions [{s, e, text}] (source time, may carry *emphasis*), words: recognized words, segments: cut list.
// Returns { sfx: [{t, kind, volume, auto}], zooms: [{s, e, kind, scale, ax, ay, auto}] } in source time.
export function planAutoEdit({ lines = [], words = [], segments = [], duration = 0, style = 'info', density = 'mid', sfx = true, zoom = true, keepSfx = [], keepZooms = [] } = {}) {
  const S = AUTO_STYLES[style] || AUTO_STYLES.info, D = AUTO_DENSITY[density] || AUTO_DENSITY.mid;
  const ranges = keepRanges(segments.length ? segments : [{ s: 0, e: duration, keep: true }]);
  const ot = t => outTime(segments.length ? segments : [{ s: 0, e: duration, keep: true }], t);
  const rangeOf = t => ranges.find(r => t >= r.s && t < r.e) || null;
  const events = []; // {t, kind, strength, zoom: {kind, scale, dur} | null}
  for (const l of lines) {
    const segs = parseEm(l.text); const plain = stripEm(l.text).trim(); if (!plain) continue;
    const toks = wordsOfLines([{ ...l, text: plain }], words); const tokTexts = plain.split(/\s+/);
    const timeOfChar = pos => { let c = 0; for (let k = 0; k < tokTexts.length; k++) { c += tokTexts[k].length + 1; if (pos < c) return toks[k] ? toks[k].s : l.s; } return l.s; };
    let pos = 0; let strongest = 0, at = l.s;
    for (const g of segs) { if (g.em > strongest) { strongest = g.em; at = timeOfChar(pos); } pos += g.t.length; }
    if (strongest === 2) events.push({ t: at, kind: S.red, strength: 3, zoom: { kind: 'punch', scale: S.punch, dur: Math.min(1.8, Math.max(0.8, l.e - at)) } });
    else if (strongest === 1) events.push({ t: at, kind: S.yellow, strength: 1.5, zoom: density === 'high' ? { kind: 'punch', scale: 1 + (S.punch - 1) * 0.6, dur: Math.min(1.4, Math.max(0.7, l.e - at)) } : null });
    if (LIST_RE.test(plain)) events.push({ t: l.s, kind: S.list, strength: 2, zoom: null });
    else if (TWIST_RE.test(normKo(plain))) events.push({ t: l.s, kind: S.twist, strength: 2, zoom: style === 'fun' ? { kind: 'punch', scale: S.punch, dur: Math.min(1.5, l.e - l.s) } : null });
  }
  // new topic after a long cut: the first caption of a kept range that starts with a topic word
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].s - ranges[i - 1].e < 1.5) continue;
    const l = lines.find(x => x.s >= ranges[i].s - 0.05 && x.s < ranges[i].s + 1.5);
    if (l && TOPIC_RE.test(stripEm(l.text).trim())) events.push({ t: ranges[i].s, kind: S.topic, strength: 2.2, zoom: { kind: 'out', scale: 1.12, dur: 0.7 } });
  }
  const outSfx = [], outZooms = [];
  const keptSfxOut = keepSfx.map(s => ot(s.t)), keptZoom = keepZooms.map(z => ({ s: z.s, e: z.e }));
  events.sort((a, b) => b.strength - a.strength || a.t - b.t);
  const sfxGap = D.sfxGap * S.gapMul, zoomGap = D.zoomGap * S.gapMul;
  const takenSfx = [...keptSfxOut], takenZoom = [];
  for (const ev of events) {
    const r = rangeOf(ev.t); if (!r) continue; const o = ot(ev.t);
    if (sfx && ev.kind && !takenSfx.some(x => Math.abs(x - o) < sfxGap * (ev.strength >= 3 ? 0.6 : 1))) {
      takenSfx.push(o); outSfx.push({ t: Math.max(r.s, ev.t - 0.03), kind: ev.kind, volume: VOL[ev.kind] ?? 0.45, auto: true });
    }
    if (zoom && ev.zoom) {
      const s = Math.max(r.s, ev.t - 0.02), e = Math.min(r.e, s + ev.zoom.dur); if (e - s < 0.4) continue;
      const clash = [...keptZoom, ...outZooms].some(z => z.s < e + 0.2 && z.e > s - 0.2) || takenZoom.some(x => Math.abs(x - ot(s)) < zoomGap);
      if (!clash) { takenZoom.push(ot(s)); outZooms.push({ s, e, kind: ev.zoom.kind, scale: ev.zoom.scale, ax: 0.5, ay: 0.42, auto: true }); }
    }
  }
  // slow push-in over long takes that nothing else moves
  if (zoom) for (const r of ranges) {
    if (r.e - r.s < D.pushMin) continue;
    if ([...keptZoom, ...outZooms].some(z => z.s < r.e && z.e > r.s)) continue;
    outZooms.push({ s: r.s, e: r.e, kind: 'in', scale: S.push, ax: 0.5, ay: 0.42, auto: true });
  }
  outSfx.sort((a, b) => a.t - b.t); outZooms.sort((a, b) => a.s - b.s);
  return { sfx: outSfx, zooms: outZooms };
}
