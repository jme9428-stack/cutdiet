// Right-hand inspector (like CapCut's property panel): edits the clip selected on the timeline or the preview —
// a caption, a text or image overlay, a sound effect or the music. With nothing selected it shows the project summary.
import { FONT_CATALOG, fontInfo, SUB_PRESETS, ZOOM_KINDS, POS_LABELS } from './fxlogic.js';
import { capChars } from './emtext.js';
import { ensureFont } from './decorate.js';

export function initInspector(api) {
  const { state, fmtClock, escapeHtml } = api; const $ = id => document.getElementById(id);
  const box = $('insClip'), proj = $('insProject'); let shown = null;
  const parseClock = v => { const m = String(v).trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]) : NaN; };
  const alive = c => c && c.ref && (c.kind === 'cap' ? (api.captionsOf() || []).includes(c.ref) : c.kind === 'ov' ? state.fx.overlays.includes(c.ref) : c.kind === 'sfx' ? state.fx.sfx.includes(c.ref) : c.kind === 'zoom' ? state.fx.zooms.includes(c.ref) : c.kind === 'bgm' ? !!state.bgm.ready : false);
  const span = c => c.kind === 'sfx' ? { s: c.ref.t, e: null } : c.kind === 'bgm' ? { s: c.ref.start || 0, e: null } : { s: c.ref.s, e: c.ref.e };
  const fontOpts = sel => FONT_CATALOG.map(f => `<option value="${f.f}"${f.f === sel ? ' selected' : ''}>${f.k}</option>`).join('');
  const times = c => { const t = span(c); return `<div class="times"><label>시작</label><input data-f="s" value="${fmtClock(t.s)}" aria-label="시작">${t.e != null ? `<label>끝</label><input data-f="e" value="${fmtClock(t.e)}" aria-label="끝">` : '<span></span><span></span>'}</div>`; };
  const acts = (c, extra = '') => `<div class="acts">${c.kind === 'cap' || c.kind === 'ov' ? '<button class="btn sm" data-a="split" title="재생 위치에서 둘로 (Ctrl+B)">✂ 재생 위치에서 나누기</button>' : ''}<button class="btn sm" data-a="play" title="이 클립부터 재생">▶</button>${extra}${c.kind !== 'bgm' ? '<button class="btn sm ghost" data-a="del" title="Delete">삭제</button>' : ''}<button class="btn sm ghost" data-a="close">선택 해제</button></div>`;
  function template(c) {
    const r = c.ref;
    if (c.kind === 'cap') return `<div class="ins"><div class="kind">자막</div><textarea data-f="text" aria-label="자막 글자" placeholder="자막 글자 (Enter로 확정)">${escapeHtml(r.text)}</textarea><div class="capmeta muted" data-meta></div><div class="embtns"><button class="btn sm em1" data-em="1" title="고른 글자(없으면 커서 단어)를 노랑으로">노랑 강조</button><button class="btn sm em2" data-em="2" title="정말 중요한 곳만 빨강으로">빨강 강조</button><button class="btn sm ghost" data-em="0">강조 빼기</button></div>${times(c)}${acts(c)}<p class="hint">글꼴·색·위치는 모든 자막에 같이 적용됩니다. 강조는 <code>*단어*</code>(노랑) · <code>**단어**</code>(빨강)로 저장됩니다.</p><button class="btn sm" data-a="style">자막 스타일 열기</button></div>`;
    if (c.kind === 'zoom') { const anchor = Object.entries(POS_LABELS).map(([k, v]) => { const xy = { ax: { l: 0.2, c: 0.5, r: 0.8 }[k[1]], ay: { t: 0.25, m: 0.5, b: 0.75 }[k[0]] }; const on = Math.abs((r.ax ?? 0.5) - xy.ax) < 0.05 && Math.abs((r.ay ?? 0.5) - xy.ay) < 0.1; return `<option value="${k}"${on ? ' selected' : ''}>${v}</option>`; }).join(''); return `<div class="ins"><div class="kind">줌 효과${r.auto ? ' · 자동' : ''}</div><div class="field"><label>종류</label><select data-f="zkind">${Object.entries(ZOOM_KINDS).map(([k, v]) => `<option value="${k}"${k === (r.kind || 'hold') ? ' selected' : ''}>${v}</option>`).join('')}</select></div><div class="field"><span class="pair grow"><label>배율</label><input type="range" data-f="zscale" min="103" max="200" step="1" value="${Math.round((r.scale || 1.2) * 100)}"><span class="mono small" data-zval>${(r.scale || 1.2).toFixed(2)}×</span></span></div><div class="field"><label>중심</label><select data-f="zanchor">${anchor}</select></div>${times(c)}${acts(c)}</div>`; }
    if (c.kind === 'ov' && r.type === 'text') { const st = r.style || SUB_PRESETS.outline; return `<div class="ins"><div class="kind">텍스트 · 레이어 ${(r.layer || 0) + 1}</div><textarea data-f="text" aria-label="텍스트">${escapeHtml(r.text)}</textarea><div class="field"><label>글꼴</label><select data-f="font">${fontOpts(st.font)}</select></div><div class="field"><label>글자색</label><input type="color" data-f="color" value="${st.color || '#ffffff'}"></div><div class="field"><span class="pair grow"><label>크기</label><input type="range" data-f="w" min="15" max="300" step="1" value="${Math.round((r.w || 0.06) * 1000)}"></span></div><div class="field"><span class="pair grow"><label>불투명</label><input type="range" data-f="opacity" min="10" max="100" step="5" value="${Math.round((r.opacity ?? 1) * 100)}"></span></div>${times(c)}${acts(c)}</div>`; }
    if (c.kind === 'ov') return `<div class="ins"><div class="kind">이미지 · 레이어 ${(r.layer || 0) + 1}</div><p class="hint">${escapeHtml(r.name || '')}</p><div class="field"><span class="pair grow"><label>크기</label><input type="range" data-f="iw" min="3" max="100" step="1" value="${Math.round((r.w || 0.25) * 100)}"></span></div><div class="field"><span class="pair grow"><label>불투명</label><input type="range" data-f="opacity" min="10" max="100" step="5" value="${Math.round((r.opacity ?? 1) * 100)}"></span></div>${times(c)}${acts(c)}</div>`;
    if (c.kind === 'sfx') return `<div class="ins"><div class="kind">효과음</div><p>${escapeHtml(r.name || r.kind)}</p><div class="field"><span class="pair grow"><label>음량</label><input type="range" data-f="volume" min="10" max="100" step="5" value="${Math.round((r.volume ?? 0.8) * 100)}"></span></div>${times(c)}${acts(c)}</div>`;
    return `<div class="ins"><div class="kind">배경음악</div><p>${escapeHtml(r.name || '')}</p>${times(c)}<p class="hint">시작 위치는 타임라인에서 끌어 옮길 수도 있습니다. 음량·덕킹은 오디오 탭에서.</p>${acts(c, '<button class="btn sm" data-a="audio">오디오 탭</button>')}</div>`;
  }
  function refreshTimes(c) {
    const t = span(c);
    for (const inp of box.querySelectorAll('input[data-f="s"],input[data-f="e"]')) if (document.activeElement !== inp) inp.value = fmtClock(inp.dataset.f === 's' ? t.s : t.e);
    const ta = box.querySelector('textarea[data-f="text"]'); if (ta && document.activeElement !== ta && ta.value !== c.ref.text) ta.value = c.ref.text; // changed elsewhere (caption list, preview)
    meta(c);
  }
  // caption: characters (spaces included) and time on screen against the rules (12–16 chars, 1.2–3 s)
  function meta(c) {
    const m = box.querySelector('[data-meta]'); if (!m || c.kind !== 'cap') return; const n = capChars(c.ref.text), d = c.ref.e - c.ref.s;
    const warn = n > 16 ? ' · 16자가 넘어요 (나누기 추천)' : d < 1.2 ? ' · 1.2초보다 짧아 읽기 어려울 수 있어요' : d > 3 ? ' · 3초가 넘어요' : '';
    m.textContent = `${n}자 · ${d.toFixed(1)}초${warn}`; m.classList.toggle('over', !!warn);
  }
  function render(force) {
    const c = state.selClip;
    if (!alive(c)) { if (!box.hidden || shown) { box.hidden = true; box.innerHTML = ''; proj.hidden = false; shown = null; } return; }
    if (shown === c.ref && !force) { refreshTimes(c); return; }
    shown = c.ref; proj.hidden = true; box.hidden = false; box.innerHTML = template(c); meta(c);
  }
  // caption text: Enter confirms (Shift+Enter is a line break); the emphasis buttons keep the textarea's selection
  box.addEventListener('keydown', e => {
    const ta = e.target.closest('textarea[data-f="text"]'); if (!ta || e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
    const c = state.selClip; if (!alive(c) || c.kind !== 'cap') return; e.preventDefault(); ta.blur(); api.changed(c);
  });
  box.addEventListener('mousedown', e => { if (e.target.closest('button[data-em]')) e.preventDefault(); });
  box.addEventListener('input', e => {
    const c = state.selClip; if (!alive(c)) return; const el = e.target; const f = el.dataset.f; const r = c.ref; if (!f || f === 's' || f === 'e') return;
    if (f === 'text') { r.text = el.value; if (c.kind === 'cap') r.edited = true; else r.name = el.value.slice(0, 20); ensureFont(c.kind === 'cap' ? state.fx.subs.style.font : (r.style && r.style.font), el.value); }
    else if (f === 'font') { r.style = { ...(r.style || SUB_PRESETS.outline), font: el.value }; const info = fontInfo(el.value); if (info) r.style.weight = info.w; ensureFont(el.value, r.text).then(() => api.changed(c)); }
    else if (f === 'color') r.style = { ...(r.style || SUB_PRESETS.outline), color: el.value };
    else if (f === 'w') r.w = Number(el.value) / 1000;
    else if (f === 'iw') r.w = Number(el.value) / 100;
    else if (f === 'opacity') r.opacity = Number(el.value) / 100;
    else if (f === 'volume') r.volume = Number(el.value) / 100;
    else if (f === 'zscale') { r.scale = Number(el.value) / 100; r.auto = false; const v = box.querySelector('[data-zval]'); if (v) v.textContent = `${r.scale.toFixed(2)}×`; }
    else if (f === 'zkind') { r.kind = el.value; r.auto = false; if (r.kind === 'hold' && !r.ease) r.ease = 0.3; }
    else if (f === 'zanchor') { r.ax = { l: 0.2, c: 0.5, r: 0.8 }[el.value[1]] ?? 0.5; r.ay = { t: 0.25, m: 0.5, b: 0.75 }[el.value[0]] ?? 0.5; r.auto = false; }
    if (f === 'text' && c.kind === 'cap') meta(c);
    api.changed(c, f === 'text');
  });
  box.addEventListener('change', e => {
    const c = state.selClip; if (!alive(c)) return; const el = e.target; const f = el.dataset.f; if (f !== 's' && f !== 'e') return;
    const v = parseClock(el.value); const r = c.ref; if (!isFinite(v)) { render(true); api.toast('시간은 분:초 형식으로 (예: 1:23.5)'); return; }
    const t = Math.max(0, Math.min(state.duration || v, v));
    if (c.kind === 'sfx') r.t = t; else if (c.kind === 'bgm') r.start = t;
    else if (f === 's') { r.s = Math.min(t, r.e - 0.1); if (c.kind === 'cap') r.edited = true; } else { r.e = Math.max(t, r.s + 0.1); if (c.kind === 'cap') r.edited = true; }
    if (c.kind === 'zoom') r.auto = false;
    api.changed(c); render(true);
  });
  box.addEventListener('click', e => {
    const em = e.target.closest('button[data-em]');
    if (em) {
      const c = state.selClip; if (!alive(c) || c.kind !== 'cap') return; const ta = box.querySelector('textarea[data-f="text"]'); if (!ta) return;
      const next = api.emphasize ? api.emphasize(ta.value, ta.selectionStart, ta.selectionEnd, Number(em.dataset.em)) : null;
      if (next == null) { api.toast('강조할 글자를 고르거나 단어에 커서를 두세요'); return; }
      if (api.pushUndo) api.pushUndo(); c.ref.text = next; c.ref.edited = true; ta.value = next; ta.focus(); api.changed(c); return;
    }
    const b = e.target.closest('button[data-a]'); if (!b) return; const c = state.selClip; const a = b.dataset.a;
    if (a === 'close') { api.select(null); return; }
    if (!alive(c)) return;
    if (a === 'split') api.split();
    else if (a === 'del') api.del();
    else if (a === 'play') { api.seek(span(c).s + 0.01); api.play(); }
    else if (a === 'style') { api.showTab('ai'); const el = $('subPreset'); if (el) el.scrollIntoView({ block: 'center' }); }
    else if (a === 'audio') api.showTab('bgm');
  });
  return { render };
}
