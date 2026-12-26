/* =========================================================================
 * app.js — 내말을 들어줘 (UI 컨트롤러)
 *  - 즉시 분석(영상·사진·소리) / 장시간 관찰(카메라+마이크) / 우리 고양이 사전
 *  - 모든 데이터는 기기(localStorage + IndexedDB)에만 저장됩니다.
 * ========================================================================= */
import {
  SOUND_GROUPS, SOUND_TYPES, ZONES, POSTURES, INTENTS, INTENT_LIST,
  SAMPLE_CASES, soundFromSample, inferIntent, applyFeedback,
  savePatternWithoutFeedback, dictionaryConfidence, topIntentOfEntry,
  dictKeyFor, postureSummary,
} from './ethology.js';
import { analyzeBlob, analyzeRealtimeWindow, extractThumbnail } from './audio-analyzer.js';

/* ------------------------------ 기본 도우미 ------------------------------ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = (p = 'id') => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const pad2 = (n) => String(n).padStart(2, '0');
const fmtTime = (ts) => { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
const fmtDateTime = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const fmtSize = (b) => b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`;

const LS_KEY = 'listenCat.v1';
const GEMINI_LS = 'listenCat.geminiKey.v1';
const GEMINI_MODEL = 'gemini-2.5-flash';
const MAX_HISTORY = 60;
const MAX_GEMINI_BYTES = 12 * 1024 * 1024;

/* ☁️ 클라우드 AI (Worker 중계 — 사용자 API 키 불필요) */
const CLOUD_WORKER_URL = 'https://daeshin-malhae-proxy.aldntm01-say.workers.dev';
const CLOUD_HEALTH_TIMEOUT_MS = 6000;
const CLOUD_ANALYZE_TIMEOUT_MS = 35000;
const CLOUD_MAX_BYTES = 9 * 1024 * 1024; // base64 약 12MB — Worker 본문 한도(14MB) 안
const CLOUD_MIME_ALIASES = { 'image/jpg': 'image/jpeg', 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4' };
const CLOUD_MIME_ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm', 'audio/ogg', 'video/mp4', 'video/webm'];
const CLOUD_SOUND_GROUP_MAP = { '입 다문 소리': 'closed', '입 연 소리': 'open', '열었다 닫는 소리': 'vowel', '소리 단서 없음': 'unknown' };

const PROFILE_COLORS = { sage: '#E9FBDC', amber: '#FFF4C4', rose: '#FBE7EA', sky: '#DDF4FF', plum: '#F0E8F7' };

/* ------------------------------ 상태 ------------------------------ */
let state = {
  profile: { name: '우리 고양이', age: '', note: '', color: 'sage', emoji: '🐱' },
  dict: {},
  history: [],
};
let geminiKey = '';
/* cloud.status: checking → ready(catAnalyze true) | unavailable(배포 대기·오류) */
let cloud = { status: 'checking', catAnalyze: false, error: null, checkedAt: 0 };

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        state.profile = Object.assign({ name: '우리 고양이', age: '', note: '', color: 'sage', emoji: '🐱' }, p.profile || {});
        state.dict = p.dict && typeof p.dict === 'object' ? p.dict : {};
        state.history = Array.isArray(p.history) ? p.history : [];
      }
    }
  } catch (_) { /* 손상된 저장값은 무시하고 새로 시작 */ }
  try { geminiKey = localStorage.getItem(GEMINI_LS) || ''; } catch (_) { geminiKey = ''; }
}
let saveTimer = null;
function saveState(immediate = true) {
  if (immediate) {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ version: 1, profile: state.profile, dict: state.dict, history: state.history })); } catch (_) {}
  } else {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveState(true), 250);
  }
}

/* ------------------------------ IndexedDB (사진·소리) ------------------------------ */
let idbPromise = null;
function openIDB() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
    const r = indexedDB.open('listen-cat-media', 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('media')) r.result.createObjectStore('media', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }).catch((e) => { idbPromise = null; throw e; });
  return idbPromise;
}
async function idbPut(id, obj) {
  try {
    const db = await openIDB();
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction('media', 'readwrite');
        tx.objectStore('media').put({ ...obj, id, updatedAt: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  } catch (_) { return false; }
}
async function idbGet(id) {
  try {
    const db = await openIDB();
    return await new Promise((resolve) => {
      try {
        const req = db.transaction('media', 'readonly').objectStore('media').get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  } catch (_) { return null; }
}
async function idbDel(id) {
  try {
    const db = await openIDB();
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction('media', 'readwrite');
        tx.objectStore('media').delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  } catch (_) { return false; }
}
async function idbClear() {
  try {
    const db = await openIDB();
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction('media', 'readwrite');
        tx.objectStore('media').clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  } catch (_) { return false; }
}

async function pruneHistory() {
  while (state.history.length > MAX_HISTORY) {
    const old = state.history.pop();
    if (old && old.id) await idbDel(old.id);
  }
}

/* ------------------------------ 토스트 ------------------------------ */
let toastTimer = null;
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/* ------------------------------ 공통 라벨 ------------------------------ */
const zoneById = (id) => ZONES.find(z => z.id === id) || ZONES[ZONES.length - 1];
const postureLabel = (id) => (POSTURES.find(p => p.id === id) || {}).label || id;
const intentById = (id) => INTENTS[id] || null;
const soundLabelOf = (subtype) => (SOUND_TYPES[subtype] && SOUND_TYPES[subtype].label) || '소리 미상';

function patternLine(zone, subtype, postures) {
  const z = zoneById(zone);
  return `${z.emoji} ${z.label} · ${soundLabelOf(subtype)} · ${postureSummary(postures || [])}`;
}

/* =========================================================================
 * 탭 / 시트
 * ========================================================================= */
function switchTab(tab) {
  $$('.tab-btn').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.tab === tab));
  try { window.scrollTo({ top: 0 }); } catch (_) {}
  if (qaVoice) stopQaVoice(true); // 탭을 옮기면 듣던 말은 입력칸에 담기만 한다
  if (tab === 'dict') { renderDict(); renderHistory(); hydrateHistoryMedia(); }
  if (tab === 'watch') renderWatchTimeline();
}

const SHEET_IDS = ['resultSheet', 'intentSheet', 'profileSheet', 'confirmSheet'];
function syncSheetOpenState() {
  // 시트가 열려 있으면 토스트를 화면 위쪽으로 옮겨 결과 시트 내용(근거 보기 버튼 등)을 가리지 않게 한다
  const anyOpen = SHEET_IDS.some(sid => { const el = document.getElementById(sid); return el && !el.hidden; });
  document.body.classList.toggle('sheet-open', anyOpen);
  $('#sheetBackdrop').hidden = !anyOpen;
}
function openSheet(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = false;
  syncSheetOpenState();
}
function closeSheet(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = true;
  syncSheetOpenState();
}
function closeAllSheets() {
  SHEET_IDS.forEach(id => { document.getElementById(id).hidden = true; });
  syncSheetOpenState();
}

let confirmCallback = null;
function askConfirm({ title, text, okLabel = '지우기', onOk }) {
  $('#confirmHeading').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmOk').textContent = okLabel;
  confirmCallback = onOk;
  openSheet('confirmSheet');
}

/* =========================================================================
 * 프로필 / 사전 / 기록 렌더
 * ========================================================================= */
function renderProfile() {
  const p = state.profile;
  const nm = (p.name || '').trim() || '우리 고양이';
  $('#headerCatName').textContent = nm;
  $('#headerCatAvatar').textContent = p.emoji || '🐱';
  $('#headerCatAvatar').style.background = PROFILE_COLORS[p.color] || PROFILE_COLORS.sage;
  $('#profileAvatar').textContent = p.emoji || '🐱';
  $('#profileAvatar').style.background = PROFILE_COLORS[p.color] || PROFILE_COLORS.sage;
  $('#profileName').textContent = nm;
  const meta = [p.age, p.note].map(s => (s || '').trim()).filter(Boolean).join(' · ');
  $('#profileMeta').textContent = meta || '‘수정’을 눌러 이름과 메모를 적어 보세요';
}

function renderStats() {
  $('#statHistory').textContent = String(state.history.length);
  $('#statPatterns').textContent = String(Object.keys(state.dict).length);
  const verified = Object.values(state.dict).reduce((a, e) => a + (e.verified || 0), 0);
  $('#statVerified').textContent = String(verified);
}

function renderDict() {
  const box = $('#dictList');
  const entries = Object.entries(state.dict)
    .filter(([, e]) => e && e.count > 0)
    .sort((a, b) => (b[1].lastSeen || 0) - (a[1].lastSeen || 0));
  if (!entries.length) {
    box.innerHTML = `<div class="empty-box"><b>아직 쌓인 패턴이 없어요</b>결과에서 ‘맞아요’·‘다른 뜻’을 누르면 여기에 쌓여요.</div>`;
    return;
  }
  box.innerHTML = entries.map(([key, e]) => {
    const top = topIntentOfEntry(e);
    const intent = top ? (INTENTS[top.id] || { emoji: '❔', short: top.id, label: top.id }) : { emoji: '❔', short: '미확인', label: '미확인' };
    const conf = typeof e.confidence === 'number' ? e.confidence : dictionaryConfidence(e);
    const pat = patternLine(e.zone, e.subtype, e.postures || []);
    return `
      <div class="dict-item" data-dict-key="${esc(key)}">
        <div class="dict-top">
          <div>
            <div class="dict-kicker">${esc(pat)}</div>
            <div class="dict-intent"><span>${intent.emoji}</span><span>${esc(intent.short)}</span></div>
          </div>
          <div class="dict-conf"><b>${conf}%</b><span>사전 신뢰도</span></div>
        </div>
        <div class="dict-bar"><i style="width:${clamp(conf, 0, 100)}%"></i></div>
        <div class="dict-foot">
          <span>관찰 ${e.count || 0}회 · 맞아요 확인 ${e.verified || 0}회${e.lastSeen ? ` · 마지막 ${fmtDateTime(e.lastSeen)}` : ''}</span>
          <button type="button" data-del-dict="${esc(key)}">삭제</button>
        </div>
      </div>`;
  }).join('');
}

function renderHistory() {
  const box = $('#historyList');
  if (!state.history.length) {
    box.innerHTML = `<div class="empty-box"><b>아직 관찰 기록이 없어요</b>‘맞아요’를 누르거나 ‘사전에 저장’을 하면 여기에 남아요.</div>`;
    return;
  }
  box.innerHTML = state.history.map(it => {
    const z = zoneById(it.zone);
    const soundEmoji = (SOUND_TYPES[it.subtype] && SOUND_TYPES[it.subtype].emoji) || '🐾';
    const topIntent = intentById(it.top && it.top.id);
    const topLabel = topIntent ? topIntent.short : ((it.top && it.top.short) || '미확인');
    const topEmoji = topIntent ? topIntent.emoji : ((it.top && it.top.emoji) || '❔');
    const badges = [];
    if (it.isDemo) badges.push('<span class="tag demo">샘플·데모</span>');
    if (it.mode === 'watch') badges.push('<span class="tag live">관찰</span>');
    if (it.verified === true) badges.push('<span class="tag saved">✓ 맞아요</span>');
    if (it.verified === false && it.correctedTo) badges.push(`<span class="tag" style="background:#E7EDFF;color:#3D4E8C">✏️ ${esc(it.correctedTo.emoji || '')} ${esc(it.correctedTo.label || '')}(으)로 정정</span>`);
    if (it.source === 'gemini') badges.push('<span class="tag" style="background:#F0E8FF;color:#4A3B8C">✨ AI</span>');
    if (it.source === 'cloud') badges.push('<span class="tag" style="background:#E3F1FB;color:#2F4E7A">☁️ AI</span>');
    return `
      <div class="history-item" data-history-id="${esc(it.id)}">
        <div class="hi-thumb" data-media-id="${esc(it.id)}">${soundEmoji}</div>
        <div class="hi-body">
          <div class="hi-top">
            <span class="tl-time">${fmtDateTime(it.ts)}</span>
            <span>${z.emoji} ${esc(z.label)}</span>
            ${badges.join('')}
          </div>
          <div class="hi-intent">${topEmoji} ${esc(topLabel)}<small>${it.top ? it.top.prob + '%' : ''} · ${esc(it.qa ? '텍스트 질문' : soundLabelOf(it.subtype))}</small></div>
          <div class="hi-foot">
            ${it.hasAudio ? `<button type="button" data-play="${esc(it.id)}">▶ 소리 듣기</button>` : ''}
            <button type="button" class="danger" data-del-history="${esc(it.id)}">삭제</button>
          </div>
        </div>
      </div>`;
  }).join('');
  hydrateHistoryMedia();
}

async function hydrateHistoryMedia() {
  const nodes = $$('#historyList .hi-thumb[data-media-id]');
  for (const node of nodes) {
    const id = node.dataset.mediaId;
    if (node.dataset.loaded === '1') continue;
    const media = await idbGet(id);
    if (media && media.thumb) {
      node.dataset.loaded = '1';
      const img = new Image();
      img.alt = '';
      img.src = media.thumb;
      node.innerHTML = '';
      node.appendChild(img);
    }
  }
}

function renderAll() {
  renderProfile();
  renderStats();
  renderDict();
  renderHistory();
  updateGeminiUI();
}

/* =========================================================================
 * 탭 1 — 즉시 분석
 * ========================================================================= */
const sel = { zone: null, postures: new Set(), sampleId: null };
let pending = null;      // { kind, file?, previewUrl, thumb, name, size, sample? }
let currentResult = null;

function renderChips() {
  // 장소
  const zBox = $('#zoneChips');
  zBox.innerHTML = ZONES.map(z =>
    `<button type="button" class="chip ${sel.zone === z.id ? 'selected' : ''}" data-zone="${z.id}">${z.emoji} ${esc(z.label)}</button>`
  ).join('');
  // 자세
  const pBox = $('#postureChips');
  pBox.innerHTML = POSTURES.map(p =>
    `<button type="button" class="chip ${sel.postures.has(p.id) ? 'selected' : ''}" data-posture="${p.id}">${esc(p.label)}</button>`
  ).join('');
  // 샘플
  const sBox = $('#sampleChips');
  sBox.innerHTML = SAMPLE_CASES.slice(0, 4).map(c =>
    `<button type="button" class="chip sample ${sel.sampleId === c.id ? 'selected' : ''}" data-sample="${c.id}">${c.emoji} ${esc(c.name)}</button>`
  ).join('');
  renderContextSummary();
  updateAnalyzeHint();
}

/* 접힌 ‘+ 장소·자세 추가’ 서랍의 선택 요약 배지 */
function renderContextSummary() {
  const el = $('#contextSummary');
  if (!el) return;
  const parts = [];
  if (sel.zone) {
    const z = zoneById(sel.zone);
    parts.push(`<span class="ctx-tag">${z.emoji} ${esc(z.label)}</span>`);
  }
  const ps = [...sel.postures];
  if (ps.length) {
    const names = ps.slice(0, 2).map(postureLabel).join('·');
    parts.push(`<span class="ctx-tag">🐈 ${esc(names)}${ps.length > 2 ? ` +${ps.length - 2}` : ''}</span>`);
  }
  el.innerHTML = parts.length ? parts.join('') : '<span class="ctx-none">선택 없음</span>';
}

function updateAnalyzeHint() {
  let msg = '영상·사진·소리를 올리거나 샘플을 골라 주세요.';
  if (pending) {
    if (pending.kind === 'sample') msg = `‘${pending.sample.name}’ 샘플이 준비됐어요. 아래 분석하기를 눌러 주세요.`;
    else if (pending.kind === 'image') msg = '사진이 준비됐어요. 소리 없이 상황·자세·사전으로 추정해요.';
    else if (pending.kind === 'audio') msg = '소리가 준비됐어요. 분석하기를 눌러 소리 특징을 읽어 보세요.';
    else msg = '영상이 준비됐어요. 분석하기를 눌러 소리와 상황을 함께 읽어 보세요.';
  } else if (sel.zone || sel.postures.size) {
    msg = '장소·자세가 선택됐어요. 영상·사진·소리를 올리거나 샘플을 골라 주세요.';
  }
  $('#analyzeHint').textContent = msg;
}

function clearPending() {
  if (pending && pending.previewUrl) { try { URL.revokeObjectURL(pending.previewUrl); } catch (_) {} }
  pending = null;
}

function renderMediaPreview() {
  const card = $('#mediaCard');
  if (!pending) { card.hidden = true; $('#mediaPreview').innerHTML = ''; return; }
  card.hidden = false;
  const prev = $('#mediaPreview');
  if (pending.kind === 'sample') {
    const s = pending.sample;
    prev.innerHTML = `<div class="media-preview-placeholder"><span class="mp-emoji">${s.emoji}</span><div><b>샘플: ${esc(s.name)}</b><span>${esc(s.blurb)} · 가상 소리 특징으로 체험해요</span></div></div>`;
    $('#mediaTitle').textContent = '샘플 미디어';
    $('#mediaSub').textContent = '실제 마이크 없이도 분석 흐름을 체험할 수 있어요';
  } else if (pending.kind === 'image') {
    prev.innerHTML = `<img src="${pending.previewUrl}" alt="올린 사진">`;
    $('#mediaTitle').textContent = pending.name;
    $('#mediaSub').textContent = `사진 · ${fmtSize(pending.size)} · 소리 단서 없음`;
  } else if (pending.kind === 'video') {
    prev.innerHTML = `<video src="${pending.previewUrl}" controls playsinline preload="metadata"></video>`;
    $('#mediaTitle').textContent = pending.name;
    $('#mediaSub').textContent = `영상 · ${fmtSize(pending.size)} · 소리 트랙을 함께 분석해요`;
  } else {
    prev.innerHTML = `<audio src="${pending.previewUrl}" controls preload="metadata"></audio>`;
    $('#mediaTitle').textContent = pending.name;
    $('#mediaSub').textContent = `소리 · ${fmtSize(pending.size)}`;
  }
}

function selectSample(id) {
  const sample = SAMPLE_CASES.find(c => c.id === id);
  if (!sample) return;
  clearPending();
  sel.sampleId = id;
  sel.zone = sample.zone;
  sel.postures = new Set(sample.postures);
  pending = { kind: 'sample', sample, name: sample.name, size: 0, thumb: null };
  renderChips();
  renderMediaPreview();
  // 미디어 카드로 부드럽게 스크롤
  try { $('#mediaCard').scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
}

async function handleFileSelected(file) {
  if (!file) return;
  const kind = file.type.startsWith('video') ? 'video' : file.type.startsWith('audio') ? 'audio' : file.type.startsWith('image') ? 'image' : null;
  if (!kind) { toast('영상·사진·소리 파일만 올릴 수 있어요.'); return; }
  if (file.size > 80 * 1024 * 1024) { toast('파일이 너무 커요. 80MB 이하로 올려 주세요.'); return; }
  clearPending();
  sel.sampleId = null;
  const previewUrl = URL.createObjectURL(file);
  let thumb = null;
  if (kind !== 'audio') { try { thumb = await extractThumbnail(file, 320); } catch (_) { thumb = null; } }
  pending = { kind, file, previewUrl, thumb, name: file.name || '올린 파일', size: file.size };
  renderChips();
  renderMediaPreview();
  toast(kind === 'image' ? '사진을 올렸어요 · 소리 없이 상황·자세로 추정해요' : '파일을 올렸어요');
}

async function runInstantAnalysis() {
  const btn = $('#btnAnalyze');
  if (!pending) { toast('영상·사진·소리를 올리거나 샘플을 먼저 골라 주세요.'); return; }
  btn.disabled = true;
  const prevLabel = btn.textContent;
  btn.textContent = '🔎 분석 중…';
  try {
    let sound = null;
    let soundError = null;
    if (pending.kind === 'sample') {
      sound = soundFromSample(pending.sample);
    } else if (pending.kind === 'audio' || pending.kind === 'video') {
      const res = await analyzeBlob(pending.file);
      if (res && res.ok) {
        sound = { ...res, source: 'audio' };
      } else {
        soundError = res && res.reason ? res.reason : 'decode_error';
      }
    }
    const zone = sel.zone || 'other';
    const postures = [...sel.postures];
    const date = new Date();
    const analysis = inferIntent({ zone, postures, sound, dict: state.dict, date });
    analysis.zone = zone;
    analysis.postures = postures;
    currentResult = {
      mode: 'instant', analysis, sound, pending, historyId: null, feedback: null,
      ai: null, aiLoading: false, aiError: null, soundError, ts: date.getTime(),
    };
    renderResult(currentResult);
    openSheet('resultSheet');
    if (pending.kind === 'video' && soundError) toast('영상에서 소리를 읽지 못해 상황·자세로 추정했어요');
    // 클라우드 AI가 준비돼 있으면 결과를 보여 준 직후 자동으로 정밀 분석을 이어서 돌린다 (샘플·데모 제외)
    if (cloud.catAnalyze && pending.kind !== 'sample') runCloudAnalyze(currentResult);
  } catch (err) {
    toast('분석 중 문제가 생겼어요. 다시 시도해 주세요.');
  } finally {
    btn.disabled = false;
    btn.textContent = prevLabel;
  }
}

/* =========================================================================
 * 💬 AI에게 텍스트로 질문 (탭 1 맨 위 질문 바 → POST /api/cat-analyze)
 *  - 질문 한 줄을 그대로 Worker 에 보내 ☁️ 클라우드 Gemini AI 정밀 분석을 받는다
 *  - 서버 연결 실패·오프라인이면 기기 키워드 추정 + ‘다시 시도’ 버튼으로 안전하게 폴백
 * ========================================================================= */
let qaLoading = false;

/* 질문 문장에서 자주 쓰는 낱말 → 뜻(intent) 힌트 (기기 기본 추정·오프라인 폴백용) */
const QA_KEYWORD_RULES = [
  { id: 'litter',    re: /화장실|모래|소변|오줌|대변|응가|배뇨|똥/i },
  { id: 'defensive', re: /하악|으르렁|이빨|공격|화가|화남|경고|할퀴|물려|예민|짜증/i },
  { id: 'anxious',   re: /긴장|불안|무서|겁|도망|숨었|숨는|떨|귀를 뒤|부풀|경계/i },
  { id: 'pain',      re: /아파|아픈|통증|절뚝|구토|토했|토를|밥을 안|안 먹|못 먹|하루 종일 울/i },
  { id: 'hunting',   re: /채터|사냥|창밖|벌레|새를|새가|딱딱|이를 딱/i },
  { id: 'door',      re: /문 앞|문을|문 밖|현관|나가|들어가|드나|출입|문 열/i },
  { id: 'food',      re: /밥|사료|간식|먹이|배고|배가 고|먹을|물 마|물그릇|그릇/i },
  { id: 'content',   re: /골골|그르릉|편안|만족|행복|낮잠|식빵|엎드려/i },
  { id: 'greeting',  re: /인사|반가|트릴|마중|꼬리를 세우/i },
  { id: 'affection', re: /비비|문지|쓰다듬|안아|무릎|애정|꾹꾹|곁에|따라/i },
  { id: 'lonely',    re: /혼자|외로|찾아|그리/i },
  { id: 'attention', re: /놀아|놀이|관심|쳐다|야옹|울어|운다|보채|짧게 울|꼬리.{0,4}(탁탁|흔들|치)/i },
];

function qaKeywordHits(q) {
  const s = String(q || '');
  const hits = [];
  for (const r of QA_KEYWORD_RULES) if (r.re.test(s)) hits.push(r.id);
  return hits;
}

/* 질문 내용 + 장소·자세·사전으로 만드는 기기 기본 추정 (클라우드 응답 전·오프라인 폴백) */
function qaBaseAnalysis(question, date) {
  const zone = sel.zone || 'other';
  const postures = [...sel.postures];
  const base = inferIntent({ zone, postures, sound: null, dict: state.dict, date });
  base.zone = zone; base.postures = postures;
  const hits = qaKeywordHits(question);
  const priorById = {};
  (base.ranked || []).forEach(r => { priorById[r.id] = r.prob / 100; });
  const scored = INTENT_LIST.map(it => {
    const prior = priorById[it.id] != null ? priorById[it.id] : 0.03;
    const bonus = hits.includes(it.id) ? (0.42 + (hits[0] === it.id ? 0.12 : 0)) : 0;
    return { it, s: prior + bonus };
  }).sort((a, b) => b.s - a.s);
  const total = scored.reduce((a, x) => a + x.s, 0) || 1;
  const pub = (x) => ({ id: x.it.id, emoji: x.it.emoji, label: x.it.label, short: x.it.short, desc: x.it.desc, summary: x.it.desc, prob: clamp(Math.round((x.s / total) * 100), 6, 92) });
  base.top1 = pub(scored[0]);
  base.top2 = pub(scored[1]);
  if (base.top2.prob >= base.top1.prob) base.top2.prob = Math.max(5, base.top1.prob - 8);
  base.ranked = scored.slice(0, 5).map(pub);
  base.reasoning = [
    { icon: '💬', title: '적어 주신 질문', text: `“${question}”` },
    ...(base.reasoning || []).filter(r => r.title !== '소리'),
    hits.length
      ? { icon: '🔤', title: '질문 키워드', text: `‘${scored[0].it.label}’ 쪽 낱말이 보여 기기 기본 추정에 반영했어요.` }
      : { icon: '🔤', title: '질문 키워드', text: '뚜렷한 낱말이 없어 장소·자세·사전 단서로 추정했어요.' },
  ];
  if (scored[0].it.id === 'pain' && !(base.cautions || []).length) {
    base.cautions = ['통증·불편 신호일 수 있어요. 밥·물을 거부하거나 숨는 모습이 이어지면 수의사 상담을 권해요.'];
  }
  return base;
}

function buildQaCloudContext(res, question) {
  const base = res.analysis;
  const z = zoneById(base.zone);
  const behaviors = (base.postures || []).map(postureLabel);
  behaviors.push(question);
  return {
    zone: base.zone || 'other',
    zoneLabel: z.label,
    behaviors,
    timeLabel: base.timeBucket ? base.timeBucket.label : '',
    acousticSummary: `텍스트 질문: ${question}`.slice(0, 680),
    catProfile: { name: state.profile.name || '', age: state.profile.age || '', note: state.profile.note || '' },
    topPatterns: topDictionaryPatterns(5),
  };
}

function setQaLoading(on) {
  qaLoading = !!on;
  const btn = $('#qaSubmit');
  const input = $('#qaInput');
  if (btn) {
    btn.disabled = !!on;
    btn.setAttribute('aria-busy', on ? 'true' : 'false');
    btn.innerHTML = on ? '<span class="ai-loading"></span>질문 중' : '질문';
  }
  if (input) input.disabled = !!on;
  const mic = $('#btnQaVoice');
  if (mic) mic.disabled = !!on;
}

/* --- 🎤 말로 질문하기 (Web Speech API · ko-KR) --- */
const QA_PLACEHOLDER_DEFAULT = '예: 갑자기 꼬리를 탁탁 치며 울어요';
const QA_PLACEHOLDER_LISTENING = '듣고 있어요… 말씀해 주세요';
const QA_VOICE_AUTO_SUBMIT_MS = 150;
const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;
let qaVoice = null;      // 듣는 중 세션 { rec, finalText, interimText, manualStop, gotError, finished }
let qaVoiceBase = '';    // 듣기 전에 입력칸에 있던 글자
let qaVoiceAutoTimer = null;

function cancelQaVoiceAutoSubmit() {
  if (qaVoiceAutoTimer) { clearTimeout(qaVoiceAutoTimer); qaVoiceAutoTimer = null; }
}

function setQaVoiceUI(listening) {
  const btn = $('#btnQaVoice');
  const input = $('#qaInput');
  const form = $('#qaForm');
  if (btn) {
    btn.classList.toggle('is-listening', !!listening);
    btn.setAttribute('aria-pressed', listening ? 'true' : 'false');
    btn.setAttribute('aria-label', listening ? '말로 질문 멈추기' : '말로 질문하기');
    btn.title = listening ? '말로 질문 멈추기' : '말로 질문하기';
    const icon = btn.querySelector('.qa-mic-icon');
    if (icon) icon.textContent = listening ? '■' : '🎤';
  }
  if (form) form.classList.toggle('is-listening', !!listening);
  if (input) {
    input.classList.toggle('is-listening', !!listening);
    input.placeholder = listening ? QA_PLACEHOLDER_LISTENING : QA_PLACEHOLDER_DEFAULT;
  }
}

function finishQaVoice(s) {
  if (!s || s.finished) return;
  s.finished = true;
  clearTimeout(s.stopFallback);
  if (qaVoice !== s) return;
  qaVoice = null;
  setQaVoiceUI(false);
  if (s.discard) return; // 질문 전송 등으로 조용히 버린 경우
  const input = $('#qaInput');
  const spoken = String(s.finalText || s.interimText || '').trim();
  const combined = [qaVoiceBase, spoken].filter(Boolean).join(' ').trim();
  if (s.gotError) {
    // 오류 전에 들린 말이 있으면 입력칸에 남겨 둔다
    if (input) input.value = spoken ? combined : qaVoiceBase;
    return;
  }
  if (s.manualStop) {
    // 버튼을 다시 눌러 멈춘 경우: 자동 전송하지 않고 입력칸에 담아 수정·질문 누르기용으로 남긴다
    if (input) input.value = combined;
    if (spoken) toast('🎤 말한 내용을 입력칸에 담았어요. 확인하고 질문을 눌러 주세요');
    else toast('듣기를 멈췄어요');
    return;
  }
  if (spoken.length < 2) {
    if (input) input.value = qaVoiceBase;
    toast('들린 말이 없어요. 다시 눌러 말씀해 주세요');
    return;
  }
  if (input) input.value = combined;
  toast(`🎤 “${spoken}” 질문했어요!`);
  cancelQaVoiceAutoSubmit();
  const question = combined;
  qaVoiceAutoTimer = setTimeout(() => {
    qaVoiceAutoTimer = null;
    if (qaVoice || qaLoading) return;
    const cur = (($('#qaInput') || {}).value || '').trim();
    if (cur !== question) return; // 그새 사용자가 글을 고쳤으면 자동 전송하지 않는다
    runTextQuestion(question);
  }, QA_VOICE_AUTO_SUBMIT_MS);
}

function stopQaVoice(manual = true) {
  const s = qaVoice;
  if (!s) return;
  s.manualStop = !!manual;
  try { s.rec.stop(); } catch (_) {}
  // 일부 브라우저에서 onend 가 오지 않을 때를 대비한 안전장치
  clearTimeout(s.stopFallback);
  s.stopFallback = setTimeout(() => { if (qaVoice === s && !s.finished) finishQaVoice(s); }, 1500);
}

/* 듣기를 조용히 버린다(입력칸을 건드리지 않음) — 질문 전송 시 사용 */
function cancelQaVoice() {
  const s = qaVoice;
  if (!s) return;
  s.discard = true;
  s.manualStop = true;
  try { if (typeof s.rec.abort === 'function') s.rec.abort(); else s.rec.stop(); } catch (_) {}
  clearTimeout(s.stopFallback);
  s.stopFallback = setTimeout(() => { if (qaVoice === s && !s.finished) finishQaVoice(s); }, 800);
}

function startQaVoice() {
  cancelQaVoiceAutoSubmit();
  if (!SpeechRecognitionCtor) {
    toast('이 브라우저는 음성 입력을 지원하지 않아요. 키보드 마이크 버튼을 눌러 주세요!');
    return;
  }
  if (qaLoading) { toast('질문에 답하는 중이에요. 잠깐만요'); return; }
  if (rec) { toast('녹음을 멈춘 뒤 말로 질문해 주세요'); return; }
  if (watch.running) { toast('장시간 관찰을 멈춘 뒤 말로 질문해 주세요'); return; }  const input = $('#qaInput');
  qaVoiceBase = ((input && input.value) || '').trim();
  let recog;
  try { recog = new SpeechRecognitionCtor(); } catch (_) { toast('음성 입력을 시작하지 못했어요. 다시 눌러 주세요'); return; }
  const s = { rec: recog, finalText: '', interimText: '', manualStop: false, gotError: false, finished: false, stopFallback: null };
  recog.lang = 'ko-KR';
  recog.interimResults = true;
  recog.continuous = false;
  recog.maxAlternatives = 1;
  recog.onstart = () => { if (qaVoice === s) setQaVoiceUI(true); };
  recog.onresult = (e) => {
    if (qaVoice !== s) return;
    const finals = [], interims = [];
    const rs = (e && e.results) || [];
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i];
      const t = String((r && r[0] && r[0].transcript) || '').trim();
      if (!t) continue;
      if (r.isFinal) finals.push(t); else interims.push(t);
    }
    s.finalText = finals.join(' ').trim();
    s.interimText = interims.join(' ').trim();
    const live = [s.finalText, s.interimText].filter(Boolean).join(' ').trim();
    if (input && live) input.value = [qaVoiceBase, live].filter(Boolean).join(' ').trim();
  };
  recog.onerror = (e) => {
    if (qaVoice !== s) return;
    s.gotError = true;
    const code = String((e && e.error) || '');
    if (code === 'not-allowed' || code === 'service-not-allowed') toast('마이크 권한을 허용해 주세요');
    else if (code === 'no-speech') toast('들린 말이 없어요. 다시 눌러 말씀해 주세요');
    else if (code === 'audio-capture') toast('마이크를 찾을 수 없어요. 기기 마이크를 확인해 주세요');
    else if (code === 'network') toast('음성 인식 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요');
    else if (code === 'aborted') { /* 사용자가 멈춤 */ }
    else toast('음성 입력 중 문제가 생겼어요. 다시 눌러 주세요');
  };
  recog.onend = () => { finishQaVoice(s); };
  try { recog.start(); } catch (_) { toast('음성 입력을 시작하지 못했어요. 다시 눌러 주세요'); return; }
  qaVoice = s;
  setQaVoiceUI(true);
}

function onQaVoiceClick() {
  if (qaVoice) { stopQaVoice(true); return; }
  startQaVoice();
}

function qaCloudErrorMessage(err) {
  if (!err) return '클라우드 서버에 연결하지 못했어요.';
  if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return '응답이 늦어 연결을 멈췄어요.';
  if (err.code && String(err.code).indexOf('HTTP_') !== 0) return String(err.message || err.code);
  return '클라우드 서버에 연결하지 못했어요.';
}

/* 순간 장애(네트워크·5xx·타임아웃·429)면 600ms 뒤 딱 한 번만 자동 재시도 */
const CLOUD_RETRY_DELAY_MS = 600;
const CLOUD_NON_TRANSIENT_CODES = ['NOT_CONFIGURED', 'NOT_FOUND', 'UPSTREAM_AUTH', 'UPSTREAM_MODEL', 'BLOCKED', 'UPSTREAM_BAD_REQUEST'];
function isTransientCloudError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  if (CLOUD_NON_TRANSIENT_CODES.includes(code)) return false;
  if (err.name === 'AbortError' || code === 'ABORT_ERR' || code === 'NETWORK_ERROR') return true;
  const status = Number(err.status) || 0;
  if (status >= 500 || status === 429 || status === 408) return true;
  if (status >= 400 && status < 500) return false;
  if (/^HTTP_5/.test(code) || /^HTTP_42/.test(code)) return true;
  if (/^HTTP_4/.test(code)) return false;
  return true;
}

async function postCatAnalyze(body) {
  const attempt = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, CLOUD_ANALYZE_TIMEOUT_MS);
    try {
      let resp;
      try {
        resp = await fetch(`${CLOUD_WORKER_URL}/api/cat-analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
      } catch (e) {
        if (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR')) {
          const a = new Error('응답이 늦어 연결을 멈췄어요.'); a.code = 'ABORT_ERR'; a.transient = true; throw a;
        }
        const n = new Error('클라우드 서버에 연결하지 못했어요.'); n.code = 'NETWORK_ERROR'; n.transient = true; throw n;
      }
      let j = null;
      try { j = await resp.json(); } catch (_) { j = null; }
      if (!resp.ok || !j || j.ok !== true || !j.result) {
        const code = (j && j.error && j.error.code) || ('HTTP_' + resp.status);
        const message = (j && j.error && j.error.message) || '클라우드 AI 서버가 응답하지 않았어요.';
        const e = new Error(message); e.code = code; e.status = resp.status; e.transient = isTransientCloudError(e); throw e;
      }
      return j;
    } finally { clearTimeout(timer); }
  };
  try {
    return await attempt();
  } catch (err) {
    if (!err || !err.transient) throw err;
    await new Promise(r => setTimeout(r, CLOUD_RETRY_DELAY_MS));
    return await attempt();
  }
}

async function runQaCloudAnalyze(res, questionArg) {
  if (!res || res.cloudLoading) return;
  const question = questionArg || (res.qa && res.qa.question) || '';
  if (!question) return;
  res.cloudLoading = true; res.cloudError = null; res.aiError = null;
  renderResult(res);
  setQaLoading(true);
  try {
    const body = { context: buildQaCloudContext(res, question), mode: 'instant' };
    const payload = await postCatAnalyze(body);
    cloud.catAnalyze = true; cloud.status = 'ready'; cloud.error = null;
    updateCloudUI();
    const built = buildCloudAiResult(res, payload);
    res.cloud = built; res.ai = built; res.cloudError = null;
    toast('☁️ 클라우드 AI 정밀 분석 결과를 불러왔어요');
  } catch (err) {
    if (err && err.code === 'NOT_FOUND') { cloud.catAnalyze = false; cloud.status = 'unavailable'; updateCloudUI(); }
    res.cloudError = `${qaCloudErrorMessage(err)} 질문 키워드로 추정한 기본 결과를 먼저 보여 드려요.`;
    toast('☁️ 클라우드 AI는 지금 연결이 안 돼요. 키워드로 추정한 결과를 보여 드려요.');
  } finally {
    res.cloudLoading = false;
    setQaLoading(false);
    renderResult(res);
    if (currentResult === res && !$('#resultSheet').hidden) { try { $('#resultBody').scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {} }
  }
}

async function runTextQuestion(rawQuestion) {
  const question = String(rawQuestion || '').trim().slice(0, 200);
  if (!question) { toast('궁금한 고양이 행동을 먼저 적어 주세요'); try { $('#qaInput').focus(); } catch (_) {} return; }
  if (qaLoading) return;
  const input = $('#qaInput');
  if (input) { input.value = ''; try { input.blur(); } catch (_) {} }
  const date = new Date();
  const analysis = qaBaseAnalysis(question, date);
  const res = {
    mode: 'instant', qa: { question }, analysis, sound: null, pending: null,
    historyId: null, feedback: null, ai: null, aiLoading: false, aiError: null,
    cloud: null, cloudLoading: false, cloudError: null, ts: date.getTime(),
  };
  currentResult = res;
  renderResult(res);
  openSheet('resultSheet');
  if (cloud.catAnalyze || cloud.status === 'checking') {
    await runQaCloudAnalyze(res, question);
  } else {
    res.cloudError = '지금은 클라우드 AI 서버에 연결할 수 없어 질문 키워드로 추정한 기본 결과를 보여 드려요.';
    renderResult(res);
    toast('☁️ 클라우드 AI 연결이 안 돼 키워드로 추정했어요. 다시 시도해 주세요.');
  }
}

/* --- 즉석 녹음 (MediaRecorder) --- */
let rec = null;
let recFacing = 'environment';
async function openCameraStream(facing) {
  const attempts = [
    { audio: true, video: { facingMode: { exact: facing }, width: { ideal: 640 }, height: { ideal: 480 } } },
    { audio: true, video: { facingMode: { ideal: facing }, width: { ideal: 640 }, height: { ideal: 480 } } },
    { audio: true, video: true },
  ];
  let lastErr;
  for (const constraints of attempts) {
    try { return await navigator.mediaDevices.getUserMedia(constraints); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('camera open failed');
}
async function startRecording(withVideo, facingOverride) {
  if (rec) return;
  if (qaVoice) { cancelQaVoiceAutoSubmit(); stopQaVoice(true); }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('이 브라우저에서는 녹음을 지원하지 않아요. 파일 올리기나 샘플을 이용해 주세요.');
    return;
  }
  const facing = facingOverride || recFacing || 'environment';
  recFacing = facing;
  try {
    const stream = withVideo
      ? await openCameraStream(facing)
      : await navigator.mediaDevices.getUserMedia({ audio: true });
    if (typeof MediaRecorder === 'undefined') throw new Error('no MediaRecorder');
    const card = $('#recordCard');
    card.hidden = false;
    card.classList.toggle('audio-only', !withVideo);
    const flipBtn = $('#btnFlipCam');
    if (flipBtn) flipBtn.hidden = !withVideo;
    if (withVideo) {
      const rv = $('#recordVideo');
      rv.setAttribute('autoplay', '');
      rv.setAttribute('muted', '');
      rv.setAttribute('playsinline', '');
      rv.setAttribute('webkit-playsinline', '');
      rv.muted = true;
      rv.srcObject = stream;
      try { await rv.play(); } catch (_) {}
    }
    const candidates = withVideo
      ? ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      : ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mpeg'];
    let mime = '';
    for (const m of candidates) { if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) { mime = m; break; } }
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      clearInterval(rec && rec.timer);
      clearTimeout(rec && rec.autoStop);
      const finalMime = recorder.mimeType || mime || (withVideo ? 'video/webm' : 'audio/webm');
      stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
      $('#recordCard').hidden = true;
      $('#recordVideo').srcObject = null;
      rec = null;
      const blob = new Blob(chunks, { type: finalMime });
      if (!blob.size) { toast('녹음된 내용이 없어요. 다시 시도해 주세요.'); return; }
      const ext = finalMime.includes('mp4') ? (withVideo ? 'mp4' : 'm4a') : (withVideo ? 'webm' : 'webm');
      const file = new File([blob], `녹음-${Date.now()}.${ext}`, { type: finalMime });
      handleFileSelected(file);
    };
    recorder.start();
    rec = { recorder, stream, chunks, withVideo, startedAt: performance.now(), timer: null, autoStop: null };
    $('#recordLabel').textContent = withVideo ? '영상 녹음 중…' : '소리 녹음 중…';
    $('#recordTime').textContent = '0.0초';
    rec.timer = setInterval(() => {
      if (!rec) return;
      $('#recordTime').textContent = `${((performance.now() - rec.startedAt) / 1000).toFixed(1)}초`;
    }, 100);
    rec.autoStop = setTimeout(() => stopRecording(), 15000);
    try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
    toast(withVideo ? '영상 녹음을 시작했어요. 고양이를 비춰 주세요' : '소리 녹음을 시작했어요. 3~5초면 충분해요');
  } catch (err) {
    toast('카메라·마이크 권한이 필요해요. 파일 올리기나 샘플로 체험해 보세요.');
  }
}
function stopRecording() {
  if (!rec) return;
  clearInterval(rec.timer);
  clearTimeout(rec.autoStop);
  try { rec.recorder.stop(); } catch (_) {}
}

/* =========================================================================
 * 분석 결과 시트
 * ========================================================================= */
function pickTop(t) {
  return { id: t.id, emoji: t.emoji, label: t.label, short: t.short, prob: t.prob };
}

function soundMetaOf(res) {
  const base = res.analysis;
  const sound = res.sound || base.sound || null;
  if (!sound) return { group: 'unknown', subtype: 'unknown', groupLabel: SOUND_GROUPS.unknown.label, subtypeLabel: '소리 미상', emoji: '❔', confidence: 0, cues: [] };
  const group = sound.group || 'unknown';
  const subtype = sound.subtype || 'unknown';
  return {
    group, subtype,
    groupLabel: SOUND_GROUPS[group] ? SOUND_GROUPS[group].label : SOUND_GROUPS.unknown.label,
    subtypeLabel: sound.aiLabel || sound.subtypeLabel || soundLabelOf(subtype),
    emoji: (SOUND_TYPES[subtype] && SOUND_TYPES[subtype].emoji) || '🐾',
    confidence: sound.confidence || 0,
    cues: sound.cues || [],
    features: sound.features || null,
    isAI: !!sound.aiLabel,
  };
}

/* 사전 피드백에 쓸 소리 메타 — 텍스트 질문 결과는 AI가 추정한 소리(있으면)를 사용 */
function resultSoundMeta(res) {
  const baseMeta = soundMetaOf(res);
  if (!res.qa) return baseMeta;
  const shown = res.ai || res.analysis;
  const snd = shown && shown.sound;
  if (snd && snd.subtype && snd.subtype !== 'unknown') {
    return { ...baseMeta, group: snd.group || 'unknown', subtype: snd.subtype, subtypeLabel: snd.subtypeLabel || soundLabelOf(snd.subtype) };
  }
  return baseMeta;
}

function reasoningHtml(list) {
  if (!list || !list.length) return '';
  return `<ul class="reason-list">${list.map(r => `
    <li>
      <span class="reason-icon">${r.icon || '•'}</span>
      <span class="reason-text"><b>${esc(r.title)}</b>${esc(r.text)}${r.detail ? `<span class="reason-detail">${esc(r.detail)}</span>` : ''}</span>
    </li>`).join('')}</ul>`;
}

/* 뜻(의도) 12종별 — '이렇게 해 주세요' 행동 안내 (제목 1줄 + 실천 2줄) */
const INTENT_ACTIONS = {
  food: {
    title: '식사 시간과 급여량을 확인해 주세요',
    steps: ['밥그릇이 비었는지, 마지막 식사가 언제였는지 살펴보세요.', '정해진 시간에 소량씩 나눠 주면 조르는 울음이 줄어요.'],
  },
  attention: {
    title: '짧게 사냥놀이로 에너지를 풀어 주세요',
    steps: ['낚싯대·공으로 5~10분 정도 함께 놀아 주세요.', '놀이 뒤 간식이나 쓰다듬기로 마무리해 주세요.'],
  },
  door: {
    title: '문 앞 상황과 바깥 자극을 확인해 주세요',
    steps: ['문을 열어 주거나, 원하는 쪽으로 드나들 수 있게 해 주세요.', '창밖의 다른 고양이나 소리가 원인인지 살펴보세요.'],
  },
  greeting: {
    title: '먼저 눈인사하고 가볍게 마주쳐 주세요',
    steps: ['천천히 눈을 깜빡이거나 고개를 살짝 숙여 답해 주세요.', '손등을 내밀어 냄새를 맡게 해 주세요.'],
  },
  content: {
    title: '지금의 편안한 환경을 그대로 지켜 주세요',
    steps: ['잠자는 자리와 좋아하는 담요는 건드리지 마세요.', '고양이가 먼저 다가올 때까지 조용히 기다려 주세요.'],
  },
  hunting: {
    title: '사냥 놀이로 사냥 본능을 채워 주세요',
    steps: ['창가에 앉아 새·벌레를 볼 자리를 만들어 주세요.', '깃털 장난감으로 짧게 사냥 놀이를 해 주세요.'],
  },
  anxious: {
    title: '조용한 공간을 만들고 서서히 적응시켜 주세요',
    steps: ['숨을 곳과 도망칠 길을 만들어 주세요.', '큰 소리·갑작스러운 접촉을 피하고 낮은 목소리로 말해 주세요.'],
  },
  defensive: {
    title: '잠시 거리를 두고 안정을 기다려 주세요',
    steps: ['눈을 똑바로 보거나 손을 뻗지 말고 천천히 물러나 주세요.', '하악·으르렁이 멈추고 몸이 풀릴 때까지 기다려 주세요.'],
  },
  pain: {
    title: '몸을 억지로 만지지 말고 상태를 살펴보세요',
    steps: ['절뚝임·숨는 모습·식사량 변화를 자세히 지켜봐 주세요.', '증상이 이어지면 수의사와 상담해 주세요.'],
  },
  lonely: {
    title: '짧게라도 곁에서 시간을 보내 주세요',
    steps: ['외출 전후로 놀이·쓰다듬기 시간을 만들어 주세요.', '혼자 있을 때를 위해 창가 자리나 장난감을 준비해 주세요.'],
  },
  litter: {
    title: '화장실 청결과 위치를 확인해 주세요',
    steps: ['모래를 바로 치우고, 조용하고 접근하기 쉬운 곳인지 살펴보세요.', '소변·대변 상태가 평소와 다르면 수의사와 상담해 주세요.'],
  },
  affection: {
    title: '천천히 다가가 쓰다듬어 주세요',
    steps: ['손끝으로 뺨·턱 아래를 부드럽게 쓸어 주세요.', '고양이가 먼저 떠나려 하면 그대로 놓아 주세요.'],
  },
};

function actionCardHtml(intent) {
  const a = intent && INTENT_ACTIONS[intent.id];
  if (!a) return '';
  return `
    <div class="action-card" id="actionCard">
      <div class="action-head">
        <span class="action-eyebrow">💡 이렇게 해 주세요</span>
        <span class="action-for">${intent.emoji || ''} ${esc(intent.short || intent.label || '')}</span>
      </div>
      <div class="action-title">${esc(a.title)}</div>
      <ul class="action-list">${a.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
    </div>`;
}

function intentCardHtml(intent, rank) {
  const isTop = rank === 1;
  const summary = String((isTop && (intent.summary || intent.desc)) || '').trim();
  const headline = String(intent.aiTitle || intent.label || '').trim();
  const subLabel = (intent.aiTitle && intent.label && intent.aiTitle !== intent.label) ? String(intent.label) : '';
  if (isTop) {
    return `
    <div class="intent-card top1" id="top1Card">
      ${summary ? `<p class="result-lead" id="top1Summary">${esc(summary)}</p><div class="lead-sep" aria-hidden="true"></div>` : ''}
      <div class="intent-main top1-main">
        <span class="intent-emoji">${intent.emoji || '❔'}</span>
        <div class="intent-text">
          <b id="top1Title">${esc(headline)}</b>
          ${subLabel ? `<span class="intent-sublabel">${esc(subLabel)}</span>` : ''}
        </div>
        <div class="intent-prob"><b>${intent.prob}%</b><span>가능성</span></div>
      </div>
      <div class="prob-bar"><i style="width:${clamp(intent.prob, 0, 100)}%"></i></div>
    </div>`;
  }
  return `
    <div class="intent-card top2">
      <div class="intent-rank">다음으로 가능성 있어요</div>
      <div class="intent-main">
        <span class="intent-emoji">${intent.emoji || '❔'}</span>
        <div class="intent-text">
          <b>${esc(headline)}</b>
        </div>
        <div class="intent-prob"><b>${intent.prob}%</b><span>가능성</span></div>
      </div>
      <div class="prob-bar"><i style="width:${clamp(intent.prob, 0, 100)}%"></i></div>
    </div>`;
}

function renderResult(res) {
  const body = $('#resultBody');
  if (!res) { body.innerHTML = ''; return; }
  const heading = $('#resultHeading');
  if (heading) heading.textContent = res.qa ? '질문 결과' : '분석 결과';
  const isAi = !!res.ai;
  const shown = isAi ? res.ai : res.analysis;
  const base = res.analysis;
  const meta = isAi
    ? { group: res.ai.sound?.group || 'unknown', subtype: res.ai.sound?.subtype || 'unknown', subtypeLabel: res.ai.sound?.subtypeLabel || res.ai.sound?.aiLabel || 'AI가 들은 소리', groupLabel: (SOUND_GROUPS[res.ai.sound?.group] || SOUND_GROUPS.unknown).label, emoji: (SOUND_TYPES[res.ai.sound?.subtype] && SOUND_TYPES[res.ai.sound.subtype].emoji) || '✨', confidence: res.ai.sound?.confidence || 0, isAI: true }
    : soundMetaOf(res);
  const group = SOUND_GROUPS[meta.group] ? meta.group : 'unknown';
  const gInfo = SOUND_GROUPS[group];

  let stripSub = '';
  if (isAi) {
    stripSub = `AI가 들은 소리: ${esc(meta.subtypeLabel)}${meta.confidence ? ` · 신뢰 ${meta.confidence}%` : ''}`;
  } else if (meta.subtype !== 'unknown') {
    const feat = meta.features;
    const parts = [];
    if (feat) {
      if (feat.duration) parts.push(`${feat.duration.toFixed(2)}초`);
      if (feat.pitchMedian) parts.push(`약 ${Math.round(feat.pitchMedian)}Hz`);
    }
    if (meta.confidence) parts.push(`판별 신뢰 ${meta.confidence}%`);
    stripSub = parts.length ? parts.join(' · ') : '';
  } else if (res.soundError) {
    stripSub = '소리를 읽지 못해 상황·자세로 추정했어요';
  } else if (res.qa) {
    stripSub = '질문 내용을 바탕으로 기기에서 기본 추정했어요';
  } else {
    stripSub = '소리 단서 없이 상황·자세·사전으로 추정했어요';
  }

  const dateText = fmtDateTime(res.ts || base.date || Date.now());
  const intentLabel = (id) => { const i = intentById(id); return i ? i.short : id; };
  let feedbackHtml = '';
  if (res.feedback) {
    const fb = res.feedback;
    const fbIntent = intentById(fb.intentId) || { emoji: '📖', short: fb.intentId };
    const pattern = patternLine(base.zone, meta.subtype, base.postures || []);
    feedbackHtml = `
      <div class="feedback-done" id="feedbackDone">
        ${fb.type === 'agree' ? '📖 우리 고양이 사전에 기록했어요' : '✏️ 다른 뜻으로 사전을 고쳤어요'} — ${fbIntent.emoji} ${esc(fbIntent.short)}
        <small>${esc(pattern)} · 사전 신뢰도 ${fb.confidence ?? '-'}%</small>
      </div>`;
  } else {
    feedbackHtml = `
      <div class="feedback-box" id="feedbackBox">
        <div class="feedback-q">${res.historyId ? '이 해석이 맞나요?' : '이 해석이 맞나요? 답하면 사전에 쌓여요'}</div>
        <div class="feedback-btns">
          <button type="button" class="primary-btn" id="btnAgree" data-act="agree">👍 맞아요</button>
          <button type="button" class="ghost-btn" id="btnCorrect" data-act="correct">✏️ 다른 뜻</button>
        </div>
      </div>`;
  }

  const isCloudAi = isAi && res.ai.source === 'cloud';
  const badgeClass = isAi ? (isCloudAi ? 'gemini cloud' : 'gemini') : 'base';
  const badgeLabel = isAi ? (isCloudAi ? '☁️ 클라우드 Gemini AI 정밀 분석' : '✨ Gemini AI 정밀 분석') : '🧠 기본 행동학 + 내 고양이 사전';
  const canGemini = !isAi && !!geminiKey && !!(res.pending && res.pending.file) && res.pending.kind !== 'sample';
  const actions = [];
  if (!res.historyId) actions.push(`<button type="button" class="ghost-btn" data-act="save">📖 사전에 저장</button>`);
  if ((cloud.catAnalyze || res.qa) && !isAi) {
    const cloudLabel = res.cloudLoading ? '<span class="ai-loading"></span>☁️ 클라우드 AI 분석 중…'
      : (res.cloud ? '☁️ 클라우드 AI 결과 다시 보기' : (res.cloudError ? '☁️ 클라우드 AI 다시 시도' : '☁️ 클라우드 AI 정밀 분석'));
    actions.push(`<button type="button" class="ghost-btn ai-btn cloud-btn" data-act="cloud" ${res.cloudLoading ? 'disabled' : ''}>${cloudLabel}</button>`);
  }
  if (canGemini) actions.push(`<button type="button" class="ghost-btn ai-btn" data-act="gemini" ${res.aiLoading ? 'disabled' : ''}>${res.aiLoading ? '<span class="ai-loading"></span>AI 분석 중…' : '✨ 내 Gemini 키로 분석'}</button>`);
  if (isAi) actions.push(`<button type="button" class="ghost-btn" data-act="base">🧠 기본 분석 결과로 보기</button>`);

  const cautions = (shown.cautions || []).map(c => `<div class="caution-box"><b>⚠️ 참고하세요</b>${esc(c)}</div>`).join('');
  const aiErrorHtml = res.aiError ? `<div class="caution-box" style="background:#FBEAE6;border-color:#EBC7BF;color:#8E3A2C"><b>⚠️ AI 분석에 실패했어요</b>${esc(res.aiError)}</div>` : '';
  const cloudLoadingHtml = (res.cloudLoading && !isAi)
    ? `<div class="cloud-loading" id="cloudLoading"><span class="ai-loading"></span>${res.qa ? '☁️ 클라우드 AI가 질문을 읽고 고양이의 마음을 추정하는 중이에요…' : '☁️ 클라우드 AI가 사진·소리·단서를 함께 읽는 중이에요…'}</div>` : '';
  const cloudErrorHtml = res.cloudError
    ? `<div class="cloud-fallback" id="cloudFallback"><b>☁️ 클라우드 AI는 지금 연결이 어려워요</b>${esc(res.cloudError)}</div>` : '';

  // (1) 질문 결과 — 최상단
  const isTextOnly = res.qa && (group === 'unknown');
  // 글 질문에서 '소리 없음·판별 불가' 띠는 위에 두지 않는다(근거 안으로). 소리가 실제로 읽힌 결과(영상·소리)만 위에 한 줄 요약
  const topSoundHtml = (!res.qa && group !== 'unknown')
    ? `<div class="group-strip compact ${group}" id="topSoundStrip">
        <span class="g-emoji">${meta.emoji}</span>
        <div><b>${esc(gInfo.label)} · ${esc(meta.subtypeLabel)}</b><span>${esc(stripSub || '')}</span></div>
      </div>` : '';

  // (3) 클릭하면 열리는 근거
  const soundDetailHtml = `
      <div class="detail-block" id="soundSummary">
        <div class="result-section-title">🎧 소리·단서 요약</div>
        <div class="group-strip compact ${group}">
          <span class="g-emoji">${meta.emoji}</span>
          <div><b>${esc(gInfo.label)} · ${esc(meta.subtypeLabel)}</b><span>${esc(stripSub || (isTextOnly ? '글 질문과 장소·자세, 우리 고양이 사전으로 추정했어요.' : ''))}</span></div>
        </div>
      </div>`;
  const visualCuesHtml = (isAi && Array.isArray(shown.visualCues) && shown.visualCues.length)
    ? `<div class="detail-block" id="visualCuesBlock"><div class="result-section-title">📷 화면에서 본 단서</div><div class="visual-cues">${shown.visualCues.map(c => `<span class="cue-chip">${esc(c)}</span>`).join('')}</div></div>` : '';
  const reasons = shown.reasoning || [];
  const detailTitle = res.qa ? '🔎 질문에 대한 근거 보기' : '🔎 자세히 보기 · 분석 근거';
  const detailBoxHtml = `
    <details class="detail-box" id="detailBox"${res.detailOpen ? ' open' : ''}>
      <summary class="detail-summary"><span class="detail-title">${detailTitle}</span><span class="detail-count">근거 ${reasons.length}개</span></summary>
      <div class="detail-body">
        ${res.qa ? `<div class="detail-block" id="detailQaBlock"><div class="result-section-title">💬 적어 주신 질문</div><div class="detail-qa" id="detailQaEcho">${esc(res.qa.question)}</div></div>` : ''}
        ${visualCuesHtml}
        ${soundDetailHtml}
        <div class="detail-block" id="reasonsBlock">
          <div class="result-section-title">🧩 왜 이렇게 추정했나요</div>
          ${reasoningHtml(reasons)}
        </div>
      </div>
    </details>`;

  // 화면 순서(v5): (1) 요약이 맨 위 — top1.summary → 제목·확률 → 💡 이렇게 해 주세요 → 다음 가능성(Top2) → (2) 근거 보기(접힘) → (3) 맞아요/다른 뜻 → 저장·보기 버튼
  body.innerHTML = `
    <div class="result-top">
      <span class="source-badge compact ${badgeClass}">${badgeLabel}</span>
      <span class="result-date">${esc(dateText)}</span>
    </div>
    ${res.qa ? `<div class="qa-echo compact" id="qaEcho" title="${esc(res.qa.question)}">💬 ${esc(res.qa.question)}</div>` : ''}
    ${cloudLoadingHtml}
    ${topSoundHtml}
    <div class="result-answer" id="resultAnswer">
      ${intentCardHtml(shown.top1, 1)}
      ${actionCardHtml(shown.top1)}
      ${cautions}
      ${shown.top2 ? intentCardHtml(shown.top2, 2) : ''}
    </div>
    ${cloudErrorHtml}
    ${aiErrorHtml}
    ${detailBoxHtml}
    ${feedbackHtml}
    <p class="disclaimer">${isAi ? (isCloudAi ? (res.qa ? '☁️ 클라우드 Gemini AI가 적어 주신 질문과 단서를 함께 읽어 추정한 결과예요. ' : '☁️ 클라우드 Gemini AI가 올린 미디어와 단서를 함께 읽어 추정한 결과예요. ') : 'Gemini AI가 올린 미디어와 단서를 함께 읽어 추정한 결과예요. ') : ''}이 해석은 확률 기반 참고이며 수의학적 진단이 아니에요. 건강이 걱정되면 수의사와 상담하세요.</p>
    ${actions.length ? `<div class="result-actions">${actions.join('')}</div>` : ''}
  `;
}

function ensureHistoryItem(res) {
  if (res.historyId) {
    const found = state.history.find(h => h.id === res.historyId);
    if (found) return found;
  }
  const shown = res.ai || res.analysis;
  const base = res.analysis;
  const meta = resultSoundMeta(res);

  if (res.mode === 'watch' && res.event) {
    const ev = res.event;
    const id = ev.id;
    const item = {
      id, ts: ev.ts, mode: 'watch', isDemo: !!ev.isDemo, zone: ev.zone, postures: ev.postures || [],
      subtype: meta.subtype, group: meta.group, soundLabel: meta.subtypeLabel,
      top: pickTop(shown.top1), second: shown.top2 ? pickTop(shown.top2) : null,
      source: res.ai ? (res.ai.source === 'cloud' ? 'cloud' : 'gemini') : 'base', verified: null, correctedTo: null,
      hasMedia: !!ev.thumb, hasAudio: !!(ev.audioBlob || ev.hasAudio),
    };
    state.history.unshift(item);
    res.historyId = id;
    res.event.historyId = id;
    res.event.saved = true;
    pruneHistory();
    saveState();
    renderAll();
    return item;
  }

  const id = uid('h');
  const item = {
    id, ts: res.ts || Date.now(), mode: 'instant', isDemo: !!(res.pending && (res.pending.kind === 'sample' || res.pending.isDemo)),
    qa: res.qa ? res.qa.question : null,
    zone: base.zone || 'other', postures: base.postures || [],
    subtype: meta.subtype, group: meta.group, soundLabel: meta.subtypeLabel,
    top: pickTop(shown.top1), second: shown.top2 ? pickTop(shown.top2) : null,
    source: res.ai ? (res.ai.source === 'cloud' ? 'cloud' : 'gemini') : 'base', verified: null, correctedTo: null,
    hasMedia: !!(res.pending && res.pending.thumb), hasAudio: false,
  };
  res.historyId = id;
  state.history.unshift(item);
  pruneHistory();
  saveState();
  renderAll();

  // 사진·소리는 IndexedDB에 저장 (용량 제한: 영상은 4MB 이하만 소리 보관)
  if (res.pending && res.pending.kind !== 'sample' && res.pending.file) {
    const p = res.pending;
    const audio = p.kind === 'audio' ? p.file : (p.kind === 'video' && p.file.size <= 4 * 1024 * 1024 ? p.file : null);
    idbPut(id, { thumb: p.thumb || null, audio }).then((ok) => {
      if (ok) {
        item.hasAudio = !!audio;
        saveState(true);
        renderHistory();
      }
    });
  }
  return item;
}

function handleSaveOnly(res) {
  if (!res) return;
  if (res.historyId) { toast('이미 사전에 저장했어요'); return; }
  ensureHistoryItem(res);
  if (res.mode === 'watch' && res.event) renderWatchTimeline();
  renderResult(res);
  toast('📖 사전에 저장했어요');
}

function handleFeedback(res, agree, chosenId) {
  if (!res) return;
  if (res.feedback) return;
  if (res.qa && res.cloudLoading) { toast('☁️ 클라우드 AI가 질문을 읽는 중이에요. 잠시만 기다려 주세요'); return; }
  const shown = res.ai || res.analysis;
  const base = res.analysis;
  const meta = resultSoundMeta(res);
  const intentId = agree ? shown.top1.id : chosenId;
  if (!intentId || !intentById(intentId)) { toast('뜻을 찾지 못했어요. 다시 골라 주세요.'); return; }
  const ctx = { zone: base.zone || 'other', subtype: meta.subtype, postures: base.postures || [] };
  const entry = applyFeedback(state.dict, { ...ctx, intentId, agree, topIntentId: shown.top1.id });
  const item = ensureHistoryItem(res);
  if (item) {
    item.verified = agree ? true : false;
    item.subtype = meta.subtype; item.group = meta.group; item.soundLabel = meta.subtypeLabel;
    item.top = pickTop(shown.top1);
    item.source = res.ai ? (res.ai.source === 'cloud' ? 'cloud' : 'gemini') : 'base';
    if (!agree) {
      const ci = INTENTS[intentId];
      item.correctedTo = { id: intentId, emoji: ci.emoji, label: ci.short };
    } else {
      item.correctedTo = null;
    }
  }
  if (res.mode === 'watch' && res.event) {
    res.event.verified = agree;
    res.event.feedback = { type: agree ? 'agree' : 'correct', intentId };
    res.event.ai = res.ai;
    res.event.saved = true;
  }
  res.feedback = { type: agree ? 'agree' : 'correct', intentId, confidence: entry.confidence };
  saveState();
  renderAll();
  if (res.mode === 'watch') renderWatchTimeline();
  renderResult(res);
  const ci = INTENTS[intentId];
  toast(agree ? '우리 고양이 사전에 기록했어요 📖' : `‘${ci.short}’(으)로 사전을 고쳤어요`);
}

function openIntentSheet(res) {
  const cur = res.ai ? res.ai.top1.id : res.analysis.top1.id;
  const ranked = res.analysis.ranked || [];
  const probById = {};
  ranked.forEach(r => { probById[r.id] = r.prob; });
  $('#intentList').innerHTML = `<div class="intent-grid">${INTENT_LIST.map(i => `
    <button type="button" class="intent-opt ${i.id === cur ? 'current' : ''}" data-intent="${i.id}">
      <span class="opt-emoji">${i.emoji}</span>
      <span>${esc(i.label)}<span class="opt-prob">${esc(i.short)}${probById[i.id] ? ` · 기본 추정 ${probById[i.id]}%` : ''}</span></span>
    </button>`).join('')}</div>`;
  openSheet('intentSheet');
}

/* --- 결과 시트 이벤트 위임 --- */
function bindResultSheet() {
  $('#resultClose').addEventListener('click', () => closeSheet('resultSheet'));
  $('#resultBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || !currentResult) return;
    const act = btn.dataset.act;
    if (act === 'agree') handleFeedback(currentResult, true);
    else if (act === 'correct') openIntentSheet(currentResult);
    else if (act === 'save') handleSaveOnly(currentResult);
    else if (act === 'gemini') runGemini(currentResult);
    else if (act === 'cloud') {
      const cur = currentResult;
      if (cur.qa) runQaCloudAnalyze(cur);
      else if (cur.cloud && !cur.cloudError) { cur.ai = cur.cloud; cur.aiError = null; renderResult(cur); }
      else runCloudAnalyze(cur);
    }
    else if (act === 'base') { currentResult.ai = null; currentResult.aiError = null; renderResult(currentResult); }
  });
  // 상세 근거 펼침 상태 유지 (재렌더링돼도 접히지 않게)
  $('#resultBody').addEventListener('toggle', (e) => {
    if (e.target && e.target.id === 'detailBox' && currentResult) currentResult.detailOpen = e.target.open;
  }, true);
  $('#intentClose').addEventListener('click', () => closeSheet('intentSheet'));
  $('#intentList').addEventListener('click', (e) => {
    const opt = e.target.closest('[data-intent]');
    if (!opt || !currentResult) return;
    closeSheet('intentSheet');
    handleFeedback(currentResult, false, opt.dataset.intent);
  });
}

/* =========================================================================
 * Gemini AI 정밀 분석 (선택 사항)
 * ========================================================================= */
function updateGeminiUI() {
  const status = $('#geminiStatus');
  const removeBtn = $('#btnRemoveGemini');
  const input = $('#geminiKeyInput');
  if (geminiKey) {
    status.textContent = '연결됨 — 분석 결과 화면에서 ‘✨ 내 Gemini 키로 분석’을 누를 수 있어요.';
    status.classList.add('ok');
    removeBtn.hidden = false;
    input.placeholder = '저장됨 — 바꾸려면 새 키를 입력';
  } else {
    status.textContent = '미설정 — 기본 행동학 + 내 고양이 사전으로 분석해요.';
    status.classList.remove('ok');
    removeBtn.hidden = true;
    input.placeholder = '여기에 Gemini API 키';
  }
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function callGemini(file, baseContext) {
  const primary = file.type || (file.name.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream');
  const b64 = arrayBufferToBase64(await file.arrayBuffer());
  const z = zoneById(baseContext.zone);
  const posturesText = (baseContext.postures || []).map(postureLabel).join(', ') || '선택 안 함';
  const prompt = [
    '너는 고양이 행동학(veterinary ethology) 전문가야. 첨부한 미디어는 고양이의 소리(또는 영상·사진)야.',
    '첨부 미디어와 아래 단서를 함께 보고 고양이의 뜻을 추정해.',
    `- 장소: ${z.label}`,
    `- 관찰된 자세/행동: ${posturesText}`,
    `- 촬영 시각: ${new Date().toLocaleString('ko-KR')}`,
    '아래 intent_id 후보 중 가장 가능성 높은 뜻 2개를 골라. 반드시 지정된 JSON 형식만, 한국어로 짧게 답해.',
    'intent_id 후보: food(배고픔·밥), attention(관심·놀이), door(문 열어줘), greeting(인사·반가움), content(편안·만족), hunting(사냥 흥분·채터링), anxious(긴장·불안), defensive(화남·방어 경고), pain(통증·불편), lonely(외로움), litter(화장실 요구·불편), affection(애정·스킨십)',
    'JSON 형식: {"top1":{"intent_id":"...","confidence":0-100},"top2":{"intent_id":"...","confidence":0-100},"sound_group":"closed|open|vowel|unknown","sound_label":"예: 야옹, 트릴, 골골송, 채터링, 하악","reasoning":["이유 1","이유 2","이유 3"],"caution":["필요한 경우 주의 문구"]}',
    '확률 기반 참고이며 수의학적 진단이 아니라는 점을 지켜. 미디어에 고양이 소리가 없으면 시각·상황 단서만으로 추정해.',
  ].join('\n');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiKey)}`;
  const body = {
    contents: [{ parts: [ { inline_data: { mime_type: primary, data: b64 } }, { text: prompt } ] }],
    generationConfig: { temperature: 0.25, response_mime_type: 'application/json' },
  };
  const resp = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try { const j = await resp.json(); if (j.error && j.error.message) msg += ` · ${j.error.message}`; } catch (_) {}
    throw new Error(msg);
  }
  const json = await resp.json();
  const text = ((json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [])
    .map(p => p.text || '').join('');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 응답에서 JSON을 찾지 못했어요.');
  const parsed = JSON.parse(m[0]);
  return parsed;
}

function buildAiResult(res, parsed) {
  const base = res.analysis;
  const pick = (t, fallback) => {
    const id = t && t.intent_id;
    if (id && INTENTS[id]) {
      const conf = clamp(Math.round(Number(t.confidence) || fallback.prob), 5, 95);
      return { ...INTENTS[id], prob: conf };
    }
    return fallback;
  };
  const top1 = pick(parsed.top1, base.top1);
  let top2 = pick(parsed.top2, base.top2);
  if (top2.id === top1.id) top2 = base.top2 && base.top2.id !== top1.id ? base.top2 : base.ranked.find(r => r.id !== top1.id) || base.top2;
  const group = ['closed', 'open', 'vowel', 'unknown'].includes(parsed.sound_group) ? parsed.sound_group : (base.sound?.group || 'unknown');
  const baseSound = res.sound || base.sound || null;
  const subtype = baseSound && baseSound.subtype && baseSound.subtype !== 'unknown' ? baseSound.subtype : (group === 'vowel' ? 'meow' : group === 'closed' ? 'trill' : group === 'open' ? 'growl' : 'unknown');
  const sound = {
    ...(baseSound || {}),
    group, subtype,
    subtypeLabel: parsed.sound_label || (SOUND_TYPES[subtype] ? SOUND_TYPES[subtype].label : 'AI 소리'),
    aiLabel: parsed.sound_label || 'AI가 들은 소리',
    confidence: null,
  };
  const reasoning = (Array.isArray(parsed.reasoning) ? parsed.reasoning : []).filter(Boolean).map(t => ({ icon: '✨', title: 'AI 관찰', text: String(t) }));
  if (!reasoning.length) reasoning.push({ icon: '✨', title: 'AI 관찰', text: 'AI가 미디어와 단서를 함께 살펴 추정했어요.' });
  reasoning.push({ icon: '📍', title: '입력한 단서', text: `${zoneById(base.zone).label} · ${postureSummary(base.postures || [])} · ${base.timeBucket.label}` });
  const cautions = (Array.isArray(parsed.caution) ? parsed.caution : []).filter(Boolean).map(String);
  return {
    source: 'gemini', sourceLabel: 'Gemini AI 정밀 분석',
    top1, top2, sound, reasoning, cautions,
  };
}

async function runGemini(res) {
  if (!geminiKey) { toast('아래 고양이 사전 탭에서 Gemini API 키를 먼저 저장해 주세요.'); return; }
  if (!res.pending || !res.pending.file) { toast('Gemini 정밀 분석은 올린 영상·사진·소리 파일에서만 쓸 수 있어요.'); return; }
  if (res.pending.file.size > MAX_GEMINI_BYTES) { toast('파일이 12MB보다 커요. 짧게 잘라 올리면 AI 정밀 분석을 할 수 있어요.'); return; }
  if (res.aiLoading) return;
  res.aiLoading = true; res.aiError = null;
  renderResult(res);
  try {
    const parsed = await callGemini(res.pending.file, { zone: res.analysis.zone, postures: res.analysis.postures || [] });
    res.ai = buildAiResult(res, parsed);
    toast('✨ Gemini AI 정밀 분석 결과를 불러왔어요');
  } catch (err) {
    res.aiError = String((err && err.message) || err);
    toast('AI 정밀 분석에 실패했어요. 기본 분석 결과는 그대로예요.');
  } finally {
    res.aiLoading = false;
    renderResult(res);
    if (currentResult === res && !$('#resultSheet').hidden) { try { $('#resultBody').scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {} }
  }
}

/* =========================================================================
 * ☁️ 클라우드 AI 정밀 분석 — Worker 중계 (사용자 API 키 불필요)
 *  - 기동 시 /api/health 를 조용히 확인해 capabilities.catAnalyze 를 본다
 *  - 준비돼 있으면 결과 화면에서 자동(또는 한 번 누르기)으로 /api/cat-analyze 호출
 *  - 서버 배포 전·오류·타임아웃이면 기기 기본 분석 결과를 그대로 보여 준다
 * ========================================================================= */
function cloudStatusLabel() {
  if (cloud.status === 'checking') return '클라우드 AI 확인 중…';
  if (cloud.catAnalyze) return '클라우드 AI 연결됨';
  return '기기 기본 분석 (서버 배포 대기)';
}

function updateCloudUI() {
  const el = $('#cloudBadge');
  if (el) el.dataset.state = cloud.catAnalyze ? 'ready' : (cloud.status === 'checking' ? 'checking' : 'local');
  const text = $('#cloudBadgeText');
  if (text) text.textContent = cloudStatusLabel();
  const hint = $('#cloudBadgeHint');
  if (hint) {
    hint.textContent = cloud.catAnalyze
      ? '사진·소리·상황을 ☁️ 클라우드 AI가 함께 읽어 정밀 분석해 드려요 (키 입력 불필요)'
      : (cloud.status === 'checking'
        ? '클라우드 서버에 연결할 수 있는지 살펴보는 중이에요'
        : '기기 안에서 행동학 + 우리 고양이 사전으로 먼저 분석해요');
  }
  const keyHint = $('#cloudKeyHint');
  if (keyHint) {
    keyHint.textContent = cloud.catAnalyze
      ? '지금은 ☁️ 클라우드 AI가 자동으로 정밀 분석해 드려요. 아래 키 입력은 필요 없어요(선택).'
      : '지금은 클라우드 AI 서버가 아직 준비 중이에요. 기기 기본 분석을 먼저 쓰고, 필요하면 아래 내 Gemini 키로 직접 분석할 수 있어요(선택).';
  }
}

async function checkCloudHealth() {
  cloud.status = 'checking';
  updateCloudUI();
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, CLOUD_HEALTH_TIMEOUT_MS);
  try {
    const resp = await fetch(`${CLOUD_WORKER_URL}/api/health`, { method: 'GET', cache: 'no-store', signal: ctrl.signal });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const j = await resp.json();
    cloud.catAnalyze = !!(j && j.ok && j.capabilities && j.capabilities.catAnalyze === true);
    cloud.status = cloud.catAnalyze ? 'ready' : 'unavailable';
    cloud.error = null;
  } catch (err) {
    cloud.catAnalyze = false;
    cloud.status = 'unavailable';
    cloud.error = String((err && err.message) || err);
  } finally {
    clearTimeout(timer);
    cloud.checkedAt = Date.now();
    updateCloudUI();
    // 결과 시트가 열려 있는 중에 클라우드가 준비되면 버튼을 보여 주기 위해 다시 그린다
    if (currentResult && cloud.catAnalyze && !$('#resultSheet').hidden) renderResult(currentResult);
  }
}

function resolveCloudMime(rawType, fileName) {
  let t = String(rawType || '').split(';')[0].trim().toLowerCase();
  if (!t && fileName) {
    const ext = (String(fileName).split('.').pop() || '').toLowerCase();
    t = ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', webm: 'audio/webm', ogg: 'audio/ogg' })[ext] || '';
  }
  t = CLOUD_MIME_ALIASES[t] || t;
  return CLOUD_MIME_ALLOWED.includes(t) ? t : '';
}

/* 결과에 붙은 미디어 중 클라우드로 보낼 것 하나를 고른다 (없으면 null) */
async function collectCloudMedia(res) {
  if (res.mode === 'instant' && res.pending && res.pending.kind !== 'sample' && res.pending.file) {
    const f = res.pending.file;
    if (f.size > CLOUD_MAX_BYTES) return { skipped: 'too_large' };
    const mime = resolveCloudMime(f.type, f.name || '');
    if (!mime) return { skipped: 'unsupported' };
    return { mimeType: mime, base64: arrayBufferToBase64(await f.arrayBuffer()) };
  }
  if (res.mode === 'watch' && res.event && !res.event.isDemo) {
    const ev = res.event;
    if (ev.audioBlob && ev.audioBlob.size && ev.audioBlob.size <= CLOUD_MAX_BYTES) {
      const mime = resolveCloudMime(ev.audioBlob.type || 'audio/webm', '');
      if (mime) return { mimeType: mime, base64: arrayBufferToBase64(await ev.audioBlob.arrayBuffer()) };
    }
    if (ev.thumb) {
      const m = /^data:([a-z0-9.+\/-]+);base64,(.+)$/i.exec(ev.thumb);
      if (m) {
        const mime = resolveCloudMime(m[1], '');
        if (mime) return { mimeType: mime, base64: m[2] };
      }
    }
  }
  return null;
}

function topDictionaryPatterns(max = 5) {
  const rows = Object.values(state.dict || {}).map((e) => ({ e, conf: dictionaryConfidence(e), top: topIntentOfEntry(e) }))
    .filter((x) => x.e && x.e.count && x.top)
    .sort((a, b) => (b.e.count - a.e.count) || (b.conf - a.conf))
    .slice(0, max);
  return rows.map(({ e, conf, top }) => {
    const intent = INTENTS[top.id];
    return {
      zone: (zoneById(e.zone) || {}).label || e.zone || '',
      sound: soundLabelOf(e.subtype),
      behaviors: (e.postures || []).map(postureLabel).join('·'),
      intent: intent ? intent.short : top.id,
      count: e.count || 0,
      verified: e.verified || 0,
      confidence: conf,
    };
  });
}

function buildCloudContext(res) {
  const base = res.analysis;
  const sound = res.sound || base.sound || null;
  const z = zoneById(base.zone);
  const parts = [];
  if (sound) {
    const g = sound.group || 'unknown';
    const st = sound.subtype || 'unknown';
    parts.push(`소리군 ${(SOUND_GROUPS[g] || SOUND_GROUPS.unknown).label}`);
    parts.push(`소리 종류 ${sound.subtypeLabel || (SOUND_TYPES[st] && SOUND_TYPES[st].label) || '미상'}`);
    if (sound.confidence) parts.push(`기기 판별 신뢰 ${sound.confidence}%`);
    if (sound.source === 'sample') parts.push('샘플(가상) 소리');
    const f = sound.features;
    if (f) {
      const fp = [];
      if (f.duration) fp.push(`길이 ${Number(f.duration).toFixed(2)}초`);
      if (f.pitchMedian) fp.push(`중앙 음높이 ${Math.round(f.pitchMedian)}Hz`);
      if (f.pitchRangeSemis != null) fp.push(`음정 폭 ${Number(f.pitchRangeSemis).toFixed(1)}반음`);
      if (f.harmonicity != null) fp.push(`조화성 ${Number(f.harmonicity).toFixed(2)}`);
      if (f.syllableCount) fp.push(`음절 ${f.syllableCount}개`);
      if (f.modRate) fp.push(`맥동 ${Math.round(f.modRate)}Hz`);
      if (fp.length) parts.push('음향 특징: ' + fp.join(', '));
    }
    if (Array.isArray(sound.cues) && sound.cues.length) parts.push('음향 단서: ' + sound.cues.slice(0, 4).join(' / '));
  } else if (res.soundError) {
    parts.push('소리를 읽지 못해 음향 단서 없음');
  } else if (res.pending && res.pending.kind === 'image') {
    parts.push('사진만 있어 소리 단서 없음');
  } else {
    parts.push('소리 단서 없음');
  }
  if (res.mode === 'watch' && res.event) {
    if (res.event.isDemo) parts.push('데모 이벤트(가상)');
    if (res.event.trigger) parts.push(`감지 이유: ${res.event.trigger.reason === 'sound' ? '소리' : '움직임'}`);
  }
  return {
    zone: base.zone || 'other',
    zoneLabel: z.label,
    behaviors: (base.postures || []).map(postureLabel),
    timeLabel: base.timeBucket ? base.timeBucket.label : '',
    acousticSummary: parts.join(' · ').slice(0, 680),
    catProfile: { name: state.profile.name || '', age: state.profile.age || '', note: state.profile.note || '' },
    topPatterns: topDictionaryPatterns(5),
  };
}

function cloudSubtypeFromLabel(label) {
  const t = String(label || '');
  if (/골골|purr/i.test(t)) return 'purr';
  if (/트릴|trill|brrr/i.test(t)) return 'trill';
  if (/채터|chatter/i.test(t)) return 'chatter';
  if (/하악|hiss/i.test(t)) return 'hiss';
  if (/으르렁|growl/i.test(t)) return 'growl';
  if (/스퀴크|squeak/i.test(t)) return 'squeak';
  if (/모안|moan/i.test(t)) return 'moan';
  if (/야옹|meow/i.test(t)) return 'meow';
  return 'unknown';
}

function buildCloudAiResult(res, payload) {
  const base = res.analysis;
  const r = (payload && payload.result) || {};
  const pick = (t, fallback) => {
    if (!t) return fallback;
    const key = t.intentKey;
    if (key && INTENTS[key]) {
      const it = INTENTS[key];
      const conf = clamp(Math.round(Number(t.prob) || fallback.prob), 5, 95);
      const summary = t.summary ? String(t.summary) : it.desc;
      return { ...it, prob: conf, desc: summary, summary, aiTitle: t.title ? String(t.title) : '' };
    }
    return fallback;
  };
  const top1 = pick(r.top1, base.top1);
  let top2 = pick(r.top2, base.top2);
  if (!top2 || top2.id === top1.id) top2 = (base.top2 && base.top2.id !== top1.id) ? base.top2 : ((base.ranked || []).find(x => x.id !== top1.id) || null);
  const group = CLOUD_SOUND_GROUP_MAP[r.soundGroup] || 'unknown';
  const subtype = cloudSubtypeFromLabel(r.soundType);
  const sound = {
    ...(res.sound || base.sound || {}),
    group, subtype,
    subtypeLabel: r.soundType || '소리 단서 없음',
    aiLabel: r.soundType || '',
    confidence: 0,
  };
  const visualCues = (Array.isArray(r.visualCues) ? r.visualCues : []).map(String).filter(Boolean);
  const reasons = (Array.isArray(r.reasons) ? r.reasons : []).map(String).filter(Boolean);
  const reasoning = reasons.map(t => ({ icon: '☁️', title: '클라우드 AI 근거', text: t }));
  if (!reasoning.length) reasoning.push({ icon: '☁️', title: '클라우드 AI', text: '첨부한 미디어와 단서를 함께 살펴 추정했어요.' });
  reasoning.push({ icon: '📍', title: '입력한 단서', text: `${zoneById(base.zone).label} · ${postureSummary(base.postures || [])} · ${base.timeBucket.label}` });
  const cautions = r.caution ? [String(r.caution)] : [];
  return {
    source: 'cloud',
    sourceLabel: '☁️ 클라우드 Gemini AI 정밀 분석',
    top1, top2, sound, reasoning, cautions, visualCues,
    model: (payload && payload.model) || '',
    hadMedia: !!(payload && payload.hadMedia),
  };
}

function cloudErrorMessage(err) {
  if (!err) return '클라우드 서버에 연결하지 못했어요. 기기 기본 분석 결과는 그대로 보여 드려요.';
  if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return '응답이 늦어 지금은 연결을 멈췄어요. 기기 기본 분석 결과는 그대로 보여 드려요.';
  if (err.code && String(err.code).indexOf('HTTP_') !== 0) return String(err.message || err.code);
  return '클라우드 서버에 연결하지 못했어요. 기기 기본 분석 결과는 그대로 보여 드려요.';
}

async function runCloudAnalyze(res) {
  if (!res || res.cloudLoading) return;
  if (!cloud.catAnalyze) { toast('클라우드 AI 서버가 아직 준비되지 않았어요. 기기 기본 분석을 보여 드려요.'); return; }
  res.cloudLoading = true; res.cloudError = null;
  renderResult(res);
  try {
    const media = await collectCloudMedia(res);
    let note = '';
    if (media && media.skipped === 'too_large') note = '파일이 9MB보다 커서 ☁️ AI가 미디어를 직접 보지 못하고 상황 단서만으로 분석했어요.';
    if (media && media.skipped === 'unsupported') note = '이 미디어 형식은 AI가 직접 읽지 못해 상황 단서만으로 분석했어요.';
    const body = { context: buildCloudContext(res), mode: res.mode === 'watch' ? 'watch' : 'instant' };
    if (media && media.base64) { body.mediaBase64 = media.base64; body.mimeType = media.mimeType; }
    const payload = await postCatAnalyze(body);
    const built = buildCloudAiResult(res, payload);
    res.cloud = built;
    res.ai = built;
    res.cloudError = null;
    if (res.mode === 'watch' && res.event) res.event.ai = built;
    toast(note || '☁️ 클라우드 AI 정밀 분석 결과를 불러왔어요', note ? 3400 : 2200);
  } catch (err) {
    if (err && err.code === 'NOT_FOUND') { cloud.catAnalyze = false; cloud.status = 'unavailable'; updateCloudUI(); }
    res.cloudError = cloudErrorMessage(err);
    toast('☁️ 클라우드 AI는 지금 연결이 안 돼요. 기본 분석 결과는 그대로예요.');
  } finally {
    res.cloudLoading = false;
    renderResult(res);
    if (currentResult === res && !$('#resultSheet').hidden) { try { $('#resultBody').scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {} }
  }
}

/* =========================================================================
 * 탭 2 — 장시간 관찰
 * ========================================================================= */
const WATCH_SENS = {
  low:    { mic: -24, motion: 2.2, label: '낮음' },
  normal: { mic: -32, motion: 1.4, label: '보통' },
  high:   { mic: -40, motion: 0.8, label: '높음' },
};
let watchSens = 'normal';
let watchZone = 'auto';
let watchEvents = [];
let demoIdx = 0;

let watch = {
  running: false, audioOnly: false, stream: null, audioCtx: null, analyser: null, source: null,
  timer: null, sampleRate: 44100, rolling: [], rollingLen: 0, maxSamples: 44100 * 2.5,
  motionPrev: null, motionCanvas: null, motionCtx: null,
  triggerStreak: 0, lastTrigger: 0, startTs: 0, pendingRec: null,
  recorder: null, recMime: '', recTimer: null,
  micDb: -90, motionPct: 0,
};

function renderWatchZoneChips() {
  const box = $('#watchZoneChips');
  if (!box) return;
  const items = [{ id: 'auto', emoji: '✨', label: '자동' }, ...ZONES.map(z => ({ id: z.id, emoji: z.emoji, label: z.label }))];
  box.innerHTML = items.map(z => `<button type="button" class="chip ${watchZone === z.id ? 'selected' : ''}" data-watch-zone="${z.id}">${z.emoji} ${esc(z.label)}</button>`).join('');
  updateZonePill();
}
function updateZonePill() {
  const pill = $('#zonePill');
  if (!pill) return;
  if (watchZone === 'auto') pill.textContent = '📍 구역 자동';
  else { const z = zoneById(watchZone); pill.textContent = `${z.emoji} ${z.label}`; }
}

function featuresSummary(f) {
  if (!f) return '';
  const parts = [];
  if (f.duration) parts.push(`${f.duration.toFixed(2)}초`);
  if (f.pitchMedian) parts.push(`${Math.round(f.pitchMedian)}Hz`);
  if (f.harmonicity != null) parts.push(`울림 ${Math.round(f.harmonicity * 100)}%`);
  return parts.join(' · ');
}

function renderWatchTimeline() {
  const box = $('#watchTimeline');
  if (!box) return;
  $('#watchCount').textContent = String(watchEvents.length);
  if (!watchEvents.length) {
    box.innerHTML = `<div class="timeline-empty"><b>아직 감지된 순간이 없어요</b>관찰을 시작하거나 ‘✨ 데모 이벤트’를 눌러 보세요.</div>`;
    return;
  }
  box.innerHTML = watchEvents.map(ev => {
    const analysis = ev.analysis;
    const z = ev.zoneAuto ? { emoji: '✨', label: '구역 자동' } : zoneById(ev.zone);
    const sndLabel = ev.sound && ev.sound.subtype !== 'unknown' ? (ev.sound.subtypeLabel || soundLabelOf(ev.sound.subtype)) : '소리 약함';
    const sndEmoji = ev.sound && ev.sound.group !== 'unknown' ? ((SOUND_TYPES[ev.sound.subtype] && SOUND_TYPES[ev.sound.subtype].emoji) || '🐾') : '🐾';
    const tags = [];
    if (ev.isDemo) tags.push('<span class="tag demo">데모</span>');
    if (ev.saved) tags.push('<span class="tag saved">사전 저장됨</span>');
    if (ev.verified === true) tags.push('<span class="tag saved">✓ 맞아요</span>');
    const subParts = [];
    if (ev.sound && ev.sound.features) subParts.push(featuresSummary(ev.sound.features));
    if (ev.sound && ev.sound.source === 'sample') subParts.push('샘플 특징');
    if (!subParts.length) subParts.push('움직임·소리 감지');
    const thumb = ev.thumb ? `<img src="${ev.thumb}" alt="">` : sndEmoji;
    return `
      <div class="tl-item" data-event-id="${esc(ev.id)}">
        <div class="tl-thumb">${thumb}</div>
        <div class="tl-body">
          <div class="tl-top">
            <span class="tl-time">${fmtTime(ev.ts)}</span>
            <span>${z.emoji} ${esc(z.label)}</span>
            ${tags.join('')}
          </div>
          <div class="tl-title">${sndEmoji} ${esc(sndLabel)} → ${analysis.top1.emoji} ${esc(analysis.top1.short)} <span style="color:var(--sage-dark)">${analysis.top1.prob}%</span></div>
          <div class="tl-sub">${esc(subParts.join(' · '))}</div>
          <div class="tl-actions">
            <button type="button" class="ghost-btn" data-ev-act="open">결과 보기</button>
            ${ev.saved ? '' : '<button type="button" class="ghost-btn" data-ev-act="save">📖 사전에 저장</button>'}
            <button type="button" class="ghost-btn danger" data-ev-act="del">삭제</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

function drawWatchPlaceholder(emoji, sub = '🐾') {
  try {
    const c = document.createElement('canvas');
    c.width = 320; c.height = 240;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 320, 240);
    g.addColorStop(0, '#58CC02'); g.addColorStop(1, '#FFC800');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 320, 240);
    ctx.font = '110px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(emoji || sub, 160, 112);
    ctx.font = 'bold 22px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText('내말을 들어줘', 160, 208);
    return c.toDataURL('image/jpeg', 0.78);
  } catch (_) { return null; }
}

function sampleForSubtype(subtype) {
  return SAMPLE_CASES.find(c => c.expectSubtype === subtype) || SAMPLE_CASES[0];
}

function addDemoEvent() {
  const sample = SAMPLE_CASES[demoIdx % SAMPLE_CASES.length];
  demoIdx += 1;
  const ts = Date.now();
  const zone = watchZone === 'auto' ? sample.zone : watchZone;
  const sound = soundFromSample(sample);
  const postures = sample.postures;
  const analysis = inferIntent({ zone, postures, sound, dict: state.dict, date: new Date(ts) });
  analysis.zone = zone; analysis.postures = postures;
  const thumb = drawWatchPlaceholder(sample.emoji);
  const ev = {
    id: uid('d'), ts, zone, zoneAuto: watchZone === 'auto', isDemo: true,
    features: sample.features, sound, analysis, postures, thumb,
    saved: false, historyId: null, verified: null, feedback: null, ai: null, hasAudio: false,
  };
  watchEvents.unshift(ev);
  idbPut(ev.id, { thumb, audio: null });
  renderWatchTimeline();
  toast(`✨ 데모 이벤트: ${sample.name}`);
  try { $('#watchTimeline').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
}

function openWatchEvent(eventId) {
  const ev = watchEvents.find(e => e.id === eventId);
  if (!ev) return;
  // 최신 사전 반영을 위해 다시 추정
  const sound = ev.sound;
  const base = inferIntent({ zone: ev.zone, postures: ev.postures || [], sound, dict: state.dict, date: new Date(ev.ts) });
  base.zone = ev.zone; base.postures = ev.postures || [];
  ev.analysis = base;
  currentResult = {
    mode: 'watch', analysis: base, sound, pending: null, event: ev,
    historyId: ev.historyId, feedback: ev.feedback || null, ai: ev.ai || null,
    aiLoading: false, aiError: null,
    cloud: (ev.ai && ev.ai.source === 'cloud') ? ev.ai : null, cloudLoading: false, cloudError: null,
    ts: ev.ts,
  };
  renderResult(currentResult);
  openSheet('resultSheet');
}

function saveWatchEvent(eventId) {
  const ev = watchEvents.find(e => e.id === eventId);
  if (!ev) return;
  if (ev.saved) { toast('이미 사전에 저장했어요'); return; }
  const base = ev.analysis;
  savePatternWithoutFeedback(state.dict, { zone: ev.zone, subtype: ev.sound?.subtype || 'unknown', postures: ev.postures || [], intentId: base.top1.id });
  ensureHistoryItem({ mode: 'watch', analysis: base, sound: ev.sound, event: ev, ai: ev.ai });
  renderDict(); renderHistory(); renderStats(); saveState();
  renderWatchTimeline();
  toast('📖 사전에 저장했어요');
}

function deleteWatchEvent(eventId) {
  const ev = watchEvents.find(e => e.id === eventId);
  if (!ev) return;
  watchEvents = watchEvents.filter(e => e.id !== eventId);
  if (!ev.saved) idbDel(ev.id);
  renderWatchTimeline();
  toast('이벤트를 지웠어요');
  if (currentResult && currentResult.event && currentResult.event.id === eventId && !$('#resultSheet').hidden) closeSheet('resultSheet');
}

/* --- 관찰 엔진 --- */
async function startWatch() {
  const btn = $('#btnWatchToggle');
  if (watch.running) { stopWatch(); return; }
  if (qaVoice) { cancelQaVoiceAutoSubmit(); stopQaVoice(true); }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setWatchHint('이 브라우저에서는 카메라·마이크를 쓸 수 없어요. ‘✨ 데모 이벤트’로 체험해 보세요.');
    return;
  }
  btn.disabled = true; btn.textContent = '준비 중…';
  let stream = null, audioOnly = false;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
    });
  } catch (e1) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioOnly = true;
    } catch (e2) {
      btn.disabled = false; btn.textContent = '📷 관찰 시작';
      setWatchHint('카메라·마이크 권한이 없어서 관찰을 시작할 수 없어요. ‘✨ 데모 이벤트’로 체험해 보세요.');
      toast('카메라·마이크 권한이 필요해요');
      return;
    }
  }
  try {
    watch.audioOnly = audioOnly;
    watch.stream = stream;
    const hasVideo = !audioOnly && stream.getVideoTracks().length > 0;
    const video = $('#watchVideo');
    video.srcObject = stream;
    if (hasVideo) { video.play().catch(() => {}); $('#videoWrap').classList.add('has-video'); }
    else {
      $('#videoWrap').classList.remove('has-video');
      $('#videoPlaceholder').innerHTML = `<div class="placeholder-icon">🎤</div><b>마이크로 소리만 관찰 중</b><span>카메라 없이 소리만 감지해요</span>`;
    }
    $('#liveBadge').hidden = false;
    $('#videoPlaceholder').style.opacity = hasVideo ? '0' : '1';

    const Ctx = window.AudioContext || window.webkitAudioContext;
    watch.audioCtx = new Ctx();
    if (watch.audioCtx.state === 'suspended') { try { await watch.audioCtx.resume(); } catch (_) {} }
    watch.sampleRate = watch.audioCtx.sampleRate;
    watch.source = watch.audioCtx.createMediaStreamSource(stream);
    watch.analyser = watch.audioCtx.createAnalyser();
    watch.analyser.fftSize = 2048;
    watch.analyser.smoothingTimeConstant = 0.4;
    watch.source.connect(watch.analyser);
    watch.rolling = []; watch.rollingLen = 0;
    watch.maxSamples = Math.floor(watch.sampleRate * 2.5);
    watch.motionPrev = null;
    watch.motionCanvas = document.createElement('canvas');
    watch.motionCanvas.width = 64; watch.motionCanvas.height = 48;
    watch.motionCtx = watch.motionCanvas.getContext('2d', { willReadFrequently: true });
    watch.triggerStreak = 0; watch.lastTrigger = 0; watch.startTs = Date.now();
    watch.micDb = -90; watch.motionPct = 0;

    // 짧은 오디오 조각 녹음 준비 (가능한 경우)
    watch.recorder = null; watch.recMime = ''; watch.pendingRec = null;
    if (typeof MediaRecorder !== 'undefined') {
      try {
        const audioStream = new MediaStream(stream.getAudioTracks());
        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
        let mime = '';
        for (const m of candidates) if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) { mime = m; break; }
        const recorder = new MediaRecorder(audioStream, mime ? { mimeType: mime } : undefined);
        watch.recMime = recorder.mimeType || mime || 'audio/webm';
        recorder.ondataavailable = (e) => {
          if (!e.data || !e.data.size) return;
          const pr = watch.pendingRec;
          if (!pr) return;
          pr.chunks.push(e.data);
          pr.left -= 1;
          if (pr.left <= 0) finishPendingRec();
        };
        recorder.start(1000);
        watch.recorder = recorder;
      } catch (_) { watch.recorder = null; }
    }

    watch.running = true;
    watch.timer = setInterval(tickWatch, 120);
    btn.disabled = false; btn.textContent = '⏹ 관찰 멈추기';
    setWatchHint(`관찰 중 · 민감도 ‘${WATCH_SENS[watchSens].label}’ · 10초에 한 번 기록해요.`);
    toast('📷 관찰을 시작했어요. 고양이 자리를 비춰 주세요');
  } catch (err) {
    btn.disabled = false; btn.textContent = '📷 관찰 시작';
    stopWatch(true);
    setWatchHint('관찰을 시작하지 못했어요. ‘✨ 데모 이벤트’로 체험해 보세요.');
  }
}

function setWatchHint(msg) { const el = $('#watchHint'); if (el) el.textContent = msg; }

function finishPendingRec() {
  const pr = watch.pendingRec;
  watch.pendingRec = null;
  if (!pr) return;
  const ev = pr.event;
  try {
    if (pr.chunks.length) {
      const blob = new Blob(pr.chunks, { type: watch.recMime || 'audio/webm' });
      ev.audioBlob = blob;
      ev.hasAudio = true;
      idbPut(ev.id, { thumb: ev.thumb, audio: blob });
      const hist = state.history.find(h => h.id === ev.id);
      if (hist) { hist.hasAudio = true; saveState(); renderHistory(); }
    }
  } catch (_) {}
}

function stopWatch(silent = false) {
  if (!watch.running && !watch.stream) return;
  watch.running = false;
  clearInterval(watch.timer); watch.timer = null;
  try { if (watch.recorder && watch.recorder.state !== 'inactive') watch.recorder.stop(); } catch (_) {}
  watch.recorder = null; watch.pendingRec = null;
  if (watch.stream) { watch.stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} }); }
  if (watch.source) { try { watch.source.disconnect(); } catch (_) {} }
  if (watch.audioCtx) { try { watch.audioCtx.close(); } catch (_) {} }
  watch.stream = null; watch.source = null; watch.analyser = null; watch.audioCtx = null;
  const video = $('#watchVideo');
  video.srcObject = null;
  $('#videoWrap').classList.remove('has-video');
  $('#liveBadge').hidden = true;
  if (!$('#videoPlaceholder').dataset.orig) {
    $('#videoPlaceholder').dataset.orig = $('#videoPlaceholder').innerHTML;
  }
  $('#videoPlaceholder').innerHTML = `<div class="placeholder-icon">📷</div><b>고양이 자리를 비춰 주세요</b><span>소리·움직임이 큰 순간만 기록해요</span>`;
  $('#videoPlaceholder').style.opacity = '1';
  $('#micBar').style.width = '0%'; $('#motionBar').style.width = '0%';
  $('#micVal').textContent = '-'; $('#motionVal').textContent = '-';
  const btn = $('#btnWatchToggle');
  if (btn) { btn.disabled = false; btn.textContent = '📷 관찰 시작'; }
  if (!silent) { setWatchHint('관찰을 멈췄어요.'); toast('관찰을 멈췄어요'); }
}

function pushRolling(buf) {
  const copy = new Float32Array(buf.length);
  copy.set(buf);
  watch.rolling.push(copy);
  watch.rollingLen += copy.length;
  while (watch.rollingLen - watch.rolling[0].length >= watch.maxSamples && watch.rolling.length > 1) {
    watch.rollingLen -= watch.rolling[0].length;
    watch.rolling.shift();
  }
}
function getRolling(seconds) {
  const need = Math.floor(watch.sampleRate * seconds);
  const out = [];
  let total = 0;
  for (let i = watch.rolling.length - 1; i >= 0 && total < need; i--) {
    out.unshift(watch.rolling[i]);
    total += watch.rolling[i].length;
  }
  const res = new Float32Array(total);
  let off = 0;
  for (const c of out) { res.set(c, off); off += c.length; }
  return res;
}

function computeMotion(video) {
  if (!video || !video.videoWidth || !watch.motionCtx) return 0;
  const w = 64, h = 48;
  try {
    watch.motionCtx.drawImage(video, 0, 0, w, h);
    const data = watch.motionCtx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    let pct = 0;
    if (watch.motionPrev) {
      let diff = 0;
      for (let i = 0; i < gray.length; i++) diff += Math.abs(gray[i] - watch.motionPrev[i]);
      pct = (diff / gray.length) / 255 * 100;
    }
    watch.motionPrev = gray;
    return pct;
  } catch (_) { return 0; }
}

function tickWatch() {
  if (!watch.running) return;
  const sens = WATCH_SENS[watchSens] || WATCH_SENS.normal;
  // 1) 마이크
  let micDb = -90;
  if (watch.analyser) {
    const buf = new Float32Array(watch.analyser.fftSize);
    watch.analyser.getFloatTimeDomainData(buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    const rms = Math.sqrt(s / buf.length);
    micDb = Math.max(-90, 20 * Math.log10(rms + 1e-9));
    pushRolling(buf);
  }
  watch.micDb = micDb;
  const micPct = clamp((micDb + 70) / 70 * 100, 0, 100);
  $('#micBar').style.width = `${micPct.toFixed(0)}%`;
  $('#micVal').textContent = `${Math.round(micDb)}dB`;

  // 2) 움직임
  let motionPct = 0;
  if (!watch.audioOnly) motionPct = computeMotion($('#watchVideo'));
  watch.motionPct = motionPct;
  $('#motionBar').style.width = `${clamp(motionPct / 4 * 100, 0, 100).toFixed(0)}%`;
  $('#motionVal').textContent = watch.audioOnly ? '소리만' : `${motionPct.toFixed(1)}%`;

  // 3) 판정
  const now = Date.now();
  const micHit = micDb > sens.mic;
  const motionHit = !watch.audioOnly && motionPct > sens.motion;
  if (micHit || motionHit) watch.triggerStreak += 1; else watch.triggerStreak = 0;
  if (watch.triggerStreak >= 3 && now - watch.lastTrigger >= 10000 && now - watch.startTs >= 1500) {
    watch.triggerStreak = 0;
    watch.lastTrigger = now;
    triggerWatchEvent({ micDb, motionPct, reason: micHit ? 'sound' : 'motion' });
  }
}

function captureVideoThumb() {
  const video = $('#watchVideo');
  if (!video || !video.videoWidth) return null;
  try {
    const scale = Math.min(1, 320 / video.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } catch (_) { return null; }
}

function triggerWatchEvent({ micDb, motionPct, reason }) {
  const ts = Date.now();
  const zone = watchZone === 'auto' ? 'other' : watchZone;
  const rolling = getRolling(1.4);
  let sound = null;
  try {
    const res = analyzeRealtimeWindow(rolling, watch.sampleRate);
    if (res && res.ok) sound = { ...res, features: res.features, source: 'audio' };
  } catch (_) { sound = null; }
  const analysis = inferIntent({ zone, postures: [], sound, dict: state.dict, date: new Date(ts) });
  analysis.zone = zone; analysis.postures = [];
  let thumb = captureVideoThumb();
  if (!thumb) thumb = drawWatchPlaceholder(sound && sound.subtype !== 'unknown' ? (SOUND_TYPES[sound.subtype].emoji || '🐾') : '🐾');
  const ev = {
    id: uid('w'), ts, zone, zoneAuto: watchZone === 'auto', isDemo: false,
    features: sound ? sound.features : null, sound, analysis, postures: [],
    thumb, saved: false, historyId: null, verified: null, feedback: null, ai: null, hasAudio: false,
    trigger: { micDb: Math.round(micDb), motionPct: Number(motionPct.toFixed(2)), reason },
  };
  watchEvents.unshift(ev);
  idbPut(ev.id, { thumb, audio: null });
  if (watchEvents.length > 40) {
    const old = watchEvents.pop();
    if (old && !old.saved) idbDel(old.id);
  }
  renderWatchTimeline();
  toast(`🔔 ${reason === 'sound' ? '소리' : '움직임'} 감지! 타임라인에 기록했어요 (10초 뒤 다시 감지)`);

  // 짧은 소리 조각 녹음 (레코더가 있을 때)
  if (watch.recorder && watch.recorder.state === 'recording') {
    watch.pendingRec = { event: ev, chunks: [], left: 3 };
    setTimeout(() => { if (watch.pendingRec && watch.pendingRec.event === ev) finishPendingRec(); }, 4200);
  }
}

/* =========================================================================
 * 탭 3 — 고양이 사전 설정 / 내보내기 / 초기화
 * ========================================================================= */
function openProfileSheet() {
  const p = state.profile;
  $('#editName').value = p.name === '우리 고양이' ? '' : (p.name || '');
  $('#editName').placeholder = '예: 초코, 나비';
  $('#editAge').value = p.age || '';
  $('#editNote').value = p.note || '';
  editColor = p.color || 'sage';
  editEmoji = p.emoji || '🐱';
  highlightProfilePickers();
  openSheet('profileSheet');
}
let editColor = 'sage', editEmoji = '🐱';
function highlightProfilePickers() {
  $$('#colorSwatches .swatch').forEach(b => b.classList.toggle('selected', b.dataset.color === editColor));
  $$('#emojiPicker button').forEach(b => b.classList.toggle('selected', b.dataset.emoji === editEmoji));
}

function exportJSON() {
  const data = {
    app: '내말을 들어줘', version: 1, exportedAt: new Date().toISOString(),
    profile: state.profile,
    dictionary: state.dict,
    history: state.history,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  a.href = url;
  a.download = `naemal-deureojwo-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  toast('JSON 파일로 내보냈어요');
}

function clearAllData() {
  state.dict = {};
  state.history = [];
  watchEvents = [];
  idbClear();
  saveState();
  closeAllSheets();
  renderAll();
  renderWatchTimeline();
  toast('모든 사전과 기록을 지웠어요');
}

/* =========================================================================
 * 이벤트 바인딩 & 초기화
 * ========================================================================= */
function bindEvents() {
  // 탭
  $$('.tab-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('#headerCatChip').addEventListener('click', () => switchTab('dict'));
  $('#sheetBackdrop').addEventListener('click', () => {
    if (!$('#confirmSheet').hidden) closeSheet('confirmSheet');
    else if (!$('#intentSheet').hidden) closeSheet('intentSheet');
    else if (!$('#profileSheet').hidden) closeSheet('profileSheet');
    else if (!$('#resultSheet').hidden) closeSheet('resultSheet');
  });

  // 탭1: 칩 위임
  $('#zoneChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-zone]');
    if (!b) return;
    const id = b.dataset.zone;
    sel.zone = sel.zone === id ? null : id;
    renderChips();
  });
  $('#postureChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-posture]');
    if (!b) return;
    const id = b.dataset.posture;
    if (sel.postures.has(id)) sel.postures.delete(id); else sel.postures.add(id);
    renderChips();
  });
  $('#sampleChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sample]');
    if (b) selectSample(b.dataset.sample);
  });
  $('#btnPickFile').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) handleFileSelected(f);
  });
  $('#btnClearMedia').addEventListener('click', () => {
    clearPending(); sel.sampleId = null; renderChips(); renderMediaPreview();
    toast('선택한 미디어를 지웠어요');
  });
  $('#btnRecordVideo').addEventListener('click', () => startRecording(true));
  $('#btnRecordAudio').addEventListener('click', () => startRecording(false));
  $('#btnStopRecord').addEventListener('click', stopRecording);
  $('#btnFlipCam').addEventListener('click', () => {
    const next = recFacing === 'environment' ? 'user' : 'environment';
    if (!rec || !rec.withVideo) return;
    const oldStream = rec.stream;
    const oldRec = rec.recorder;
    clearInterval(rec.timer);
    clearTimeout(rec.autoStop);
    oldRec.onstop = null;
    try { oldRec.stop(); } catch (_) {}
    oldStream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
    $('#recordVideo').srcObject = null;
    rec = null;
    startRecording(true, next);
  });
  $('#btnAnalyze').addEventListener('click', runInstantAnalysis);

  // 탭1 맨 위 AI 텍스트 질문 바 (질문 버튼 클릭·Enter 둘 다 submit 으로 들어옴)
  $('#qaForm').addEventListener('submit', (e) => {
    e.preventDefault();
    cancelQaVoiceAutoSubmit();
    if (qaVoice) cancelQaVoice();
    runTextQuestion($('#qaInput').value);
  });
  // 🎤 말로 질문하기 — 누르면 듣기 시작, 다시 누르면 멈춤
  if ($('#btnQaVoice')) $('#btnQaVoice').addEventListener('click', onQaVoiceClick);

  // 탭2
  $('#btnWatchToggle').addEventListener('click', startWatch);
  $('#btnDemoEvent').addEventListener('click', addDemoEvent);
  $('#sensSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sens]');
    if (!b) return;
    watchSens = b.dataset.sens;
    $$('#sensSeg button').forEach(x => x.classList.toggle('active', x === b));
    if (watch.running) setWatchHint(`관찰 중 · 민감도 ‘${WATCH_SENS[watchSens].label}’ · 10초에 한 번 기록해요.`);
  });
  $('#watchZoneChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-watch-zone]');
    if (!b) return;
    watchZone = b.dataset.watchZone;
    renderWatchZoneChips();
  });
  $('#watchTimeline').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ev-act]');
    if (!btn) return;
    const item = btn.closest('[data-event-id]');
    if (!item) return;
    const id = item.dataset.eventId;
    if (btn.dataset.evAct === 'open') openWatchEvent(id);
    else if (btn.dataset.evAct === 'save') saveWatchEvent(id);
    else if (btn.dataset.evAct === 'del') deleteWatchEvent(id);
  });

  // 탭3
  $('#btnEditProfile').addEventListener('click', openProfileSheet);
  $('#profileClose').addEventListener('click', () => closeSheet('profileSheet'));
  $('#colorSwatches').addEventListener('click', (e) => {
    const b = e.target.closest('[data-color]');
    if (!b) return;
    editColor = b.dataset.color; highlightProfilePickers();
  });
  $('#emojiPicker').addEventListener('click', (e) => {
    const b = e.target.closest('[data-emoji]');
    if (!b) return;
    editEmoji = b.dataset.emoji; highlightProfilePickers();
  });
  $('#btnSaveProfile').addEventListener('click', () => {
    state.profile.name = ($('#editName').value || '').trim() || '우리 고양이';
    state.profile.age = ($('#editAge').value || '').trim();
    state.profile.note = ($('#editNote').value || '').trim();
    state.profile.color = editColor;
    state.profile.emoji = editEmoji;
    saveState();
    renderProfile();
    closeSheet('profileSheet');
    toast('프로필을 저장했어요');
  });
  $('#dictList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-del-dict]');
    if (!b) return;
    delete state.dict[b.dataset.delDict];
    saveState(); renderDict(); renderStats();
    toast('패턴을 지웠어요');
  });
  $('#historyList').addEventListener('click', async (e) => {
    const play = e.target.closest('[data-play]');
    if (play) { await playSavedAudio(play.dataset.play); return; }
    const del = e.target.closest('[data-del-history]');
    if (del) {
      const id = del.dataset.delHistory;
      state.history = state.history.filter(h => h.id !== id);
      idbDel(id);
      const ev = watchEvents.find(x => x.id === id);
      if (ev) { ev.saved = false; ev.historyId = null; }
      saveState(); renderAll(); if (watchEvents.length) renderWatchTimeline();
      toast('기록을 지웠어요');
    }
  });
  $('#btnExport').addEventListener('click', exportJSON);
  $('#btnClearAll').addEventListener('click', () => {
    askConfirm({
      title: '모든 기록과 사전을 지울까요?',
      text: '우리 고양이 사전, 관찰 기록, 저장된 사진·소리가 이 기기에서 모두 사라져요. 프로필과 AI 키는 그대로 남아요.',
      okLabel: '전체 지우기',
      onOk: clearAllData,
    });
  });
  $('#confirmCancel').addEventListener('click', () => { confirmCallback = null; closeSheet('confirmSheet'); });
  $('#confirmOk').addEventListener('click', () => {
    const cb = confirmCallback; confirmCallback = null;
    closeSheet('confirmSheet');
    if (cb) cb();
  });

  // Gemini 키
  $('#btnSaveGemini').addEventListener('click', () => {
    const v = ($('#geminiKeyInput').value || '').trim();
    if (!v) { toast('Gemini API 키를 입력해 주세요'); return; }
    geminiKey = v;
    try { localStorage.setItem(GEMINI_LS, v); } catch (_) {}
    $('#geminiKeyInput').value = '';
    updateGeminiUI();
    toast('AI 키를 이 브라우저에 저장했어요');
  });
  $('#btnRemoveGemini').addEventListener('click', () => {
    geminiKey = '';
    try { localStorage.removeItem(GEMINI_LS); } catch (_) {}
    updateGeminiUI();
    toast('AI 키를 삭제했어요');
  });
  // 사전 탭으로 돌아올 때 AI 키 입력값이 localStorage 에 남는 일 방지(이미 저장 후 비움)
}

async function playSavedAudio(id) {
  const media = await idbGet(id);
  if (!media || !media.audio) { toast('이 기록에는 저장된 소리가 없어요'); return; }
  try {
    const url = URL.createObjectURL(media.audio);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
    toast('▶ 저장된 소리를 재생해요');
  } catch (_) {
    toast('소리를 재생할 수 없어요');
  }
}

/* ------------------------------ 시작 ------------------------------ */
function init() {
  loadState();
  bindEvents();
  bindResultSheet();
  renderProfile();
  renderChips();
  renderMediaPreview();
  renderWatchZoneChips();
  renderWatchTimeline();
  renderAll();
  updateGeminiUI();
  updateCloudUI();
  checkCloudHealth(); // 조용히 /api/health 확인 — 실패해도 기기 기본 분석으로 그대로 동작
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
