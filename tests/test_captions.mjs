// Caption rules, auto-correction, emphasis markup, auto sound effects / zooms, speech gaps and adaptive silence detection.
import assert from 'node:assert/strict';
import { parseEm, stripEm, balanceEm, capChars, setEmRange } from '../src/emtext.js';
import { fixSpelling, parseDict, correctWords, cleanCaptionWords, emphasizeLines, oddLines } from '../src/captionrules.js';
import { buildCaptionLines, buildSRT, findSpeechGaps, breakScore } from '../src/textlogic.js';
import { planAutoEdit } from '../src/autoedit.js';
import { detectSegments } from '../src/cutlogic.js';
import { zoomK, captionBasePx } from '../src/fxlogic.js';
import { zoomExprs } from '../engine/lib/graph.mjs';
import { assRich } from '../engine/lib/ass.mjs';

// ---- emphasis markup ----
assert.deepEqual(parseEm('이건 *절대* 하지 **마세요**').map(p => p.em), [0, 1, 0, 2]);
assert.equal(stripEm('이건 *절대* 하지 **마세요**'), '이건 절대 하지 마세요');
assert.equal(capChars('이건 *절대* 하지'), 8); // spaces count, markup doesn't
assert.equal(stripEm(balanceEm('*열린 강조')), '열린 강조');
const se = setEmRange('이건 절대 하지 마세요', 3, 5, 1);
assert.equal(stripEm(se), '이건 절대 하지 마세요'); assert.ok(se.includes('*절대*'), se);
assert.ok(!/\*\S*\s\*/.test(se.replace('*절대*', '')), 'no stray space inside emphasis: ' + se);
assert.ok(!buildSRT([{ s: 0, e: 1, text: '*핵심*은 이거' }]).includes('*'));
console.log('emtext ok');

// ---- spelling / dictionary / correction ----
assert.equal(fixSpelling('알려 드릴께요'), '알려 드릴게요');
const dict = parseDict('클로드 코드 => Claude Code\n컷다이어트');
assert.equal(dict.rules.length, 1); assert.ok(dict.terms.includes('컷다이어트'));
const W = (arr, t0 = 0) => arr.map((text, i) => ({ text, s: t0 + i * 0.4, e: t0 + i * 0.4 + 0.35 }));
let cw = correctWords(W(['안녕', 'ありがとう', '하세요']));
assert.ok(!cw.some(w => /[぀-ヿ]/.test(w.text)), 'kana dropped');
cw = correctWords(W(['좋아요', '좋아요', '좋아요', '좋아요', '끝']));
assert.equal(cw.filter(w => w.text === '좋아요').length, 1, 'loop collapsed');
cw = correctWords([{ text: '10만', s: 0, e: 0.4 }, { text: '원짜리', s: 0.45, e: 0.9 }]);
assert.equal(cw.map(w => w.text).join(' '), '10만 원짜리');
cw = correctWords(W(['클로드', '코드', '써요']), { dict });
assert.ok(cw.map(w => w.text).join(' ').includes('Claude Code'), cw.map(w => w.text).join(' '));
const cl = cleanCaptionWords([{ text: '어', s: 0, e: 0.4 }, { text: '오늘은', s: 0.6, e: 1 }, { text: '날씨가', s: 1.1, e: 1.5 }]);
assert.ok(!cl.some(w => w.text === '어'), 'filler dropped');
console.log('captionrules ok');

// ---- line rules: 12–16 chars, 1.2–3 s, no break before a lone particle ----
const sentence = '오늘은 여러분께 영상 편집을 아주 빠르게 하는 방법을 알려 드릴게요 그리고 마지막에는 꿀팁도 하나 준비했어요'.split(' ');
const lines = buildCaptionLines(sentence.map((text, i) => ({ text, s: i * 0.5, e: i * 0.5 + 0.42 }))); // ~6 syllables a second
assert.ok(lines.length >= 3);
for (const l of lines) {
  assert.ok(capChars(l.text) <= 20, 'too long: ' + l.text);
  assert.ok(l.e - l.s >= 1.2 - 1e-6 || l === lines[lines.length - 1], 'too short on screen: ' + l.text);
  assert.ok(l.e - l.s <= 3.01, 'too long on screen: ' + l.text);
}
for (let i = 1; i < lines.length; i++) assert.ok(lines[i].s >= lines[i - 1].e - 1e-6, 'one message at a time');
{ const w = t => ({ text: t, s: 0, e: 0.3 }); assert.ok(breakScore(w('10'), w('만')) < breakScore(w('영상'), w('편집')), 'number+unit kept together'); }
assert.deepEqual(oddLines([{ s: 0, e: 0.3, text: '가나다라마바사아자차카타파하가나다라마바사' }]).length, 1);
console.log('caption lines ok');

// ---- emphasis is rare and earned ----
const emLines = [
  { s: 0, e: 2, text: '이건 절대 하지 마세요' }, { s: 2, e: 4, text: '오늘 날씨가 좋네요' },
  { s: 4, e: 6, text: '그냥 그렇게 했어요' }, { s: 6, e: 8, text: '밥을 먹었어요' },
  { s: 8, e: 10, text: '다음에 또 만나요' }, { s: 10, e: 12, text: '집에 가는 길이에요' },
];
const em = emphasizeLines(emLines);
const marked = em.filter(l => l.text.includes('*'));
assert.ok(marked.length >= 1 && marked.length <= 2, 'emphasis count ' + marked.length);
assert.ok(em[0].text.includes('*절대*'), em[0].text);
assert.equal(emphasizeLines([{ s: 0, e: 2, text: '밥을 먹었어요' }, { s: 2, e: 4, text: '집에 갔어요' }]).filter(l => l.text.includes('*')).length, 0, 'nothing forced');
console.log('emphasis ok');

// ---- auto sound effects / zooms ----
const plan = planAutoEdit({ lines: [{ s: 1, e: 3, text: '이건 **절대** 안 돼요' }, { s: 4, e: 6, text: '첫 번째 방법은' }, { s: 20, e: 22, text: '*핵심*은 이거예요' }], duration: 30, style: 'info', density: 'mid' });
assert.ok(plan.sfx.some(s => s.kind === 'thud' && s.t >= 1 && s.t < 3), JSON.stringify(plan.sfx));
assert.ok(plan.zooms.some(z => z.kind === 'punch'), 'punch zoom on red word');
assert.ok(plan.sfx.every(s => s.auto) && plan.zooms.every(z => z.auto));
for (let i = 1; i < plan.zooms.length; i++) assert.ok(plan.zooms[i].s >= plan.zooms[i - 1].e, 'zooms do not overlap');
const quiet = planAutoEdit({ lines: [{ s: 0, e: 2, text: '밥을 먹었어요' }], duration: 3, zoom: false });
assert.equal(quiet.sfx.length, 0, 'no forced effects');
console.log('autoedit ok');

// ---- zoom kinds (preview + engine) ----
const zin = { s: 0, e: 2, kind: 'in', scale: 1.2 }, zout = { ...zin, kind: 'out' }, zp = { ...zin, kind: 'punch' }; // zoomK: 0..1 progress
assert.ok(zoomK(zin, 0) < 0.01 && zoomK(zin, 2) > 0.99 && zoomK(zin, 1) > 0.4 && zoomK(zin, 1) < 0.6);
assert.ok(zoomK(zout, 0) > 0.99 && zoomK(zout, 2) < 0.01);
assert.ok(zoomK(zp, 0.5) > 0.99 && zoomK(zp, 0) < 0.01, 'punch snaps in fast');
for (const kind of ['punch', 'in', 'out', 'hold']) {
  const ex = zoomExprs({ zooms: [{ s: 1, e: 3, kind, scale: 1.2, ax: 0.5, ay: 0.5 }] }, [{ s: 0, e: 10 }]);
  assert.ok(ex && JSON.stringify(ex).length > 10, 'zoom expr ' + kind);
}
console.log('zoom ok');

// ---- one caption size; colored words in ASS ----
const st = { size: 0.055 };
const norm = Array.from({ length: 10 }, (_, i) => ({ text: '열두 글자 정도 자막' + i }));
const px = captionBasePx(norm, st, 1080, 1920, t => t.length * 0.55);
const px2 = captionBasePx([...norm, { text: '가'.repeat(40) }], st, 1080, 1920, t => t.length * 0.55);
assert.equal(px2, px, 'one outlier line does not shrink every caption');
const ass = assRich('이건 *절대* 하지 **마**', { em1: '#FFD43B', em2: '#FF4D4F' });
assert.ok(ass.includes('\\1c&H3BD4FF&') && ass.includes('\\1c&H4F4DFF&') && !ass.includes('*'), ass);
console.log('size/ass ok');

// ---- silence: gaps between words, adaptive threshold, lone blips ----
const HOP = 0.02, dur = 12, env = new Float32Array(dur / HOP).fill(-70);
const loud = (a, b, v = -20) => { for (let i = Math.round(a / HOP); i < Math.round(b / HOP); i++) env[i] = v; };
loud(0.5, 4); loud(6.3, 6.5, -32); loud(8, 11); // 0.2 s click, 12 dB under speech, alone in a 4 s pause
const segsD = detectSegments(env, HOP, dur, { threshold: -45, minSilence: 0.5, pad: 0.1, minKeep: 0.25 });
const keptAt = t => segsD.some(g => g.keep && t >= g.s && t < g.e);
assert.ok(keptAt(2) && keptAt(9), 'speech kept');
assert.ok(!keptAt(6.4), 'lone blip in a pause is cut');
const gaps = findSpeechGaps([{ text: '안녕', s: 0.5, e: 1 }, { text: '하세요', s: 1.1, e: 1.6 }, { text: '다음', s: 8, e: 8.5 }], [{ s: 0, e: dur, keep: true }], env, HOP, -45, { duration: dur });
assert.ok(gaps.some(g => g.kind === 'gap' && g.s < 3 && g.e > 7), JSON.stringify(gaps));
console.log('silence ok');
console.log('ALL CAPTION TESTS PASSED');
