/* =========================================================================
   수성구 폐기물 — 대형폐기물 수수료 계산기 · PC 모니터용 (/waste-pc/)
   data.js 의 WASTE.ITEMS 를 읽어 검색·규격 자동 매칭·합산·저장을 처리한다.
   모바일판(/waste/)과 완전히 독립된 폴더이며, 저장 키도 wastePc.* 로 분리한다.
   ========================================================================= */
(function () {
  'use strict';

  const W = window.WASTE;
  const ITEMS = W.ITEMS, CATS = W.CATS, norm = W.norm;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const won = n => Number(n || 0).toLocaleString('ko-KR');
  const byId = id => ITEMS.find(i => i.id === id);
  const catName = id => (CATS.find(c => c.id === id) || {}).name || '';

  const LS_CART = 'wastePc.cart.v1', LS_SAVED = 'wastePc.saved.v1';
  const CAT_ORDER = ['furniture', 'appliance', 'bath', 'living', 'leisure', 'hand'];

  const S = {
    tab: 1,
    q: '', parsed: null, results: [],
    cat: 'all',            // 계산하기 탭 분류 필터
    ov: {},                // 품목별 규격 입력 도우미 값
    cart: [],              // 담은 목록
    saved: [],             // 저장한 내역
    tableMode: 'abc',      // 'abc' | 'cat'
    tableCat: 'all',
    tq: ''                 // 기준표 안 빠른 검색
  };

  /* ───────────────────────── 1. 검색어 파싱 ───────────────────────── */
  function parseQuery(raw) {
    const orig = String(raw == null ? '' : raw).trim();
    let work = orig.replace(/,/g, '').replace(/[×✕✖*✂]/g, 'x');
    const q = { raw: orig, w: null, h: null, cmList: [], bare: [], liters: null, kg: null, inch: null, tiers: null, persons: null, m2: null, m3: null, pyeong: null, text: '', textNorm: '', hasNum: false };

    // 면적·부피 (m2, m3) 를 먼저 걷어낸다 (뒤의 'm' 길이 파싱과 겹치지 않게)
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:㎡|m2|m²|제곱미터)/gi, (_, n) => { q.m2 = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:㎥|m3|m³|루베)/gi, (_, n) => { q.m3 = parseFloat(n); return ' '; });

    // 가로 x 세로
    const cv = (v, u) => {
      if (!u) return v;
      u = u.toLowerCase();
      if (u === 'mm') return v / 10;
      if (u === 'm') return v * 100;
      return v;
    };
    work = work.replace(/(\d+(?:\.\d+)?)\s*(cm|센티미터|센티|㎝|mm|m)?\s*x\s*(\d+(?:\.\d+)?)\s*(cm|센티미터|센티|㎝|mm|m)?/gi, (_, a, u1, b, u2) => {
      q.w = cv(parseFloat(a), u1); q.h = cv(parseFloat(b), u2); return ' ';
    });

    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:리터|ℓ|L(?![a-zA-Z]))/g, (_, n) => { q.liters = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:kg|킬로그램|키로그램|키로|킬로)/gi, (_, n) => { q.kg = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:인치형|인치|inch)/gi, (_, n) => { q.inch = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*["″]/g, (_, n) => { q.inch = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:평형|평)/g, (_, n) => { q.pyeong = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*단/g, (_, n) => { q.tiers = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*인(?:용)?(?![치])/g, (_, n) => { q.persons = parseFloat(n); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:cm|센티미터|센티|㎝)/gi, (_, n) => { q.cmList.push(parseFloat(n)); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)\s*(?:m(?![a-zA-Z])|미터)/g, (_, n) => { q.cmList.push(parseFloat(n) * 100); return ' '; });
    work = work.replace(/(\d+(?:\.\d+)?)/g, (_, n) => { q.bare.push(parseFloat(n)); return ' '; });

    q.text = work.replace(/[(){}\[\]~+]/g, ' ').replace(/\s+/g, ' ').trim();
    q.textNorm = norm(q.text);
    q.hasNum = (q.w != null) || q.cmList.length > 0 || q.bare.length > 0 || q.liters != null || q.kg != null || q.inch != null || q.tiers != null || q.persons != null || q.m2 != null || q.m3 != null || q.pyeong != null;
    return q;
  }

  /* ───────────────────────── 2. 품목 검색 ───────────────────────── */
  const CHOSUNG = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  function chosungOf(str) {
    let out = '';
    for (const ch of String(str)) {
      const code = ch.charCodeAt(0);
      if (code >= 0xAC00 && code <= 0xD7A3) out += CHOSUNG[Math.floor((code - 0xAC00) / 588)];
      else if (/[a-z0-9]/.test(ch)) out += ch;
    }
    return out;
  }
  function isSubseq(needle, hay) {
    if (!needle) return false;
    let i = 0;
    for (const ch of hay) { if (ch === needle[i]) i++; if (i === needle.length) return true; }
    return false;
  }
  function searchItems(q) {
    const text = q.textNorm;
    if (!text) return [];
    const isJamo = /^[ㄱ-ㅎ]+$/.test(text);
    const out = [];
    for (const it of ITEMS) {
      let score = 0;
      const nn = norm(it.name);
      const names = [nn].concat(it.aliases.map(norm));
      if (names.some(n => n === text)) score = 100;
      else if (text.length >= 2 && names.some(n => n.startsWith(text))) score = 88;
      else if (text.length >= 1 && names.some(n => n.includes(text))) score = 76;
      if (score < 70 && text.length >= 2) {
        let longest = 0;
        names.forEach(n => { if (n.length >= 2 && text.includes(n) && n.length > longest) longest = n.length; });
        if (longest) score = 70 + Math.min(10, longest);
      }
      if (score < 58 && it.vars) { for (const v of it.vars) { if (v.kw && v.kw.some(k => text.includes(norm(k)))) { score = 58; break; } } }
      if (isJamo) { const cs = chosungOf(it.name); if (cs.startsWith(text)) score = Math.max(score, 82); else if (cs.includes(text)) score = Math.max(score, 54); }
      if (!score && text.length >= 2 && isSubseq(text, nn)) score = 40;
      if (score > 0) out.push({ it: it, score: score });
    }
    out.sort((a, b) => b.score - a.score || a.it.name.localeCompare(b.it.name, 'ko'));
    return out.slice(0, 10).map(x => x.it);
  }

  /* ───────────────────────── 3. 규격 입력값 → 수수료 계산 ───────────────────────── */
  function firstNum() {
    for (let i = 0; i < arguments.length; i++) { const v = arguments[i]; if (v != null && v !== '' && isFinite(v)) return Number(v); }
    return null;
  }
  function buildCtx(item, q, ov) {
    ov = ov || {};
    const c = { text: q.textNorm || '', w: null, h: null, len: null, liters: null, kg: null, inch: null, tiers: null, persons: null, m2: null, m3: null, pyeong: null };
    const b = q.bare || [];
    const kind = item.kind;

    if (kind === 'dims') {
      let w0 = null, h0 = null;
      if (q.w != null) { w0 = q.w; h0 = q.h; }
      else if (q.cmList.length >= 2) { w0 = q.cmList[0]; h0 = q.cmList[1]; }
      else if (b.length >= 2) { w0 = b[0]; h0 = b[1]; }
      else { const s = firstNum(q.cmList[0], b[0]); if (s != null) { w0 = s; h0 = s; } }
      if ('w' in ov) w0 = firstNum(ov.w);
      if ('h' in ov) h0 = firstNum(ov.h);
      c.w = w0; c.h = h0;
    }
    if (kind === 'len') c.len = firstNum(('len' in ov) ? ov.len : null, q.cmList[0], b[0]);
    if (kind === 'liters') c.liters = firstNum(('liters' in ov) ? ov.liters : null, q.liters, b[0]);
    if (kind === 'kg' || kind === 'kgper') c.kg = firstNum(('kg' in ov) ? ov.kg : null, q.kg, b[0]);
    if (kind === 'inch') c.inch = firstNum(('inch' in ov) ? ov.inch : null, q.inch, b[0]);
    if (kind === 'tiers') c.tiers = firstNum(('tiers' in ov) ? ov.tiers : null, q.tiers, b[0]);
    if (kind === 'm3' || kind === 'choice' || kind === 'fixed') c.m3 = firstNum(('m3' in ov) ? ov.m3 : null, q.m3, b[0]);
    if (kind === 'm2') {
      let a = firstNum(('m2' in ov) ? ov.m2 : null, q.m2, q.pyeong != null ? q.pyeong * 3.3 : null,
        (q.w != null && q.h != null) ? (q.w * q.h) / 10000 : null,
        q.cmList.length >= 2 ? (q.cmList[0] * q.cmList[1]) / 10000 : null,
        b.length >= 2 ? (b[0] * b[1]) / 10000 : null, b[0]);
      if (a != null) a = Math.round(a * 100) / 100;
      c.m2 = a;
    }
    if (kind === 'pyeong') {
      c.pyeong = firstNum(('pyeong' in ov) ? ov.pyeong : null, q.pyeong,
        q.m2 != null ? q.m2 / 3.3 : null,
        (q.w != null && q.h != null) ? ((q.w * q.h) / 10000) / 3.3 : null,
        q.cmList.length >= 2 ? ((q.cmList[0] * q.cmList[1]) / 10000) / 3.3 : null, b[0]);
      if (c.pyeong != null) c.pyeong = Math.round(c.pyeong * 100) / 100;
    }
    // 인원 — persons / sofa / choice(침대·전기담요) 공통
    if (kind === 'persons' || kind === 'sofa' || kind === 'choice' || kind === 'fixed') {
      c.persons = firstNum(('persons' in ov) ? ov.persons : null, q.persons, b[0]);
    }
    c.__hasVal = [c.w, c.h, c.len, c.liters, c.kg, c.inch, c.tiers, c.persons, c.m2, c.m3, c.pyeong].some(v => v != null);
    return c;
  }

  const NUMERIC_KINDS = { dims: 1, len: 1, liters: 1, kg: 1, inch: 1, tiers: 1, persons: 1, m2: 1, m3: 1, pyeong: 1, kgper: 1, sofa: 1 };

  function evaluateItem(item, c) {
    let entries, hint = null;
    if (item.build) {
      const r = item.build(c);
      entries = r.entries || []; hint = r.hint || null;
    } else {
      const vars = item.vars || [];
      let sel = -1;
      for (let i = 0; i < vars.length; i++) {
        const v = vars[i];
        const ok = v.m ? !!v.m(c) : true;
        if (ok) { sel = i; break; }
      }
      entries = vars.map((v, i) => ({
        label: v.label, price: v.price, spec: v.spec || v.label,
        warn: v.warn || null, confirm: !!(v.confirm || item.confirm), note: v.note || item.note || '',
        sel: i === sel, alt: i !== sel
      }));
    }
    entries.forEach(e => { e.confirm = !!(e.confirm || item.confirm); e.note = e.note || item.note || ''; e.warn = e.warn || null; });
    const selIdx = entries.findIndex(e => e.sel);
    const selected = selIdx >= 0 ? entries[selIdx] : null;
    let gap = false;
    if (!selected && NUMERIC_KINDS[item.kind] && c.__hasVal) gap = true;
    return { entries: entries, selected: selected, hint: hint, gap: gap };
  }

  /* ───────────────────────── 4. 결과 카드 그리기 ───────────────────────── */
  function itemCardHTML(item) {
    const ctx = buildCtx(item, S.parsed, S.ov[item.id]);
    const ev = evaluateItem(item, ctx);
    const badgeAdd = item.src === 'hand' ? ' <span class="badge-add">추가</span>' : '';
    return `<div class="card item-card" data-id="${item.id}">
      <div class="ic-head">
        <div class="ic-name">${esc(item.name)}${badgeAdd}</div>
        <span class="ic-cat">${esc(catName(item.cat))}</span>
      </div>
      <div class="ic-panel" data-panel>${panelHTML(item, ctx, ev)}</div>
      <div class="ic-helper-wrap">${helperHTML(item, ctx, S.ov[item.id])}</div>
      <div class="ic-alts" data-alts${altsInner(item, ev) ? '' : ' hidden'}>${altsInner(item, ev)}</div>
      ${item.note ? `<p class="ic-note">${esc(item.note)}</p>` : ''}
    </div>`;
  }

  function panelHTML(item, ctx, ev) {
    if (ev.selected) {
      const e = ev.selected;
      const warn = e.warn ? `<p class="res-warn">⚠️ ${esc(e.warn)}</p>` : '';
      const enote = (e.confirm && e.note && e.note !== item.note) ? `<p class="res-note">${esc(e.note)}</p>` : '';
      if (e.price == null) {
        return `<div class="res-main">
            <div class="res-info"><span class="res-tag res-tag--warn">확인 필요</span><span class="res-spec">${esc(e.label || e.spec)}</span></div>
            <div class="res-amount"><input class="amt-in" type="number" inputmode="numeric" min="0" step="100" placeholder="현장 금액(원)" data-amount="${item.id}" aria-label="현장 금액"><button class="res-add" type="button" data-addamount="${item.id}">담기</button></div>
          </div>${warn}${enote}`;
      }
      return `<div class="res-main">
          <div class="res-info">
            ${ctx.__hasVal ? '<span class="res-tag">자동 매칭</span>' : ''}
            <span class="res-spec">${esc(e.label || e.spec)}</span>${e.confirm ? ' <span class="badge-confirm">확인 필요</span>' : ''}
          </div>
          <div class="res-buy"><span class="res-price">${won(e.price)}<small>원</small></span><button class="res-add" type="button" data-add="${item.id}">담기</button></div>
        </div>${warn}${enote}`;
    }
    if (ev.gap) {
      return `<p class="res-warn">입력한 값에 맞는 규격이 기준표에 없어요. 아래 기준 중에서 골라 주세요.</p>`;
    }
    const hint = ev.hint || (item.kind === 'choice' ? '아래 규격에서 골라 주세요' : '규격을 입력하거나 아래에서 골라 주세요');
    return `<p class="res-hint">${esc(hint)}</p>`;
  }

  function helperHTML(item, ctx, ov) {
    ov = ov || {};
    const k = item.kind, h = item.helper || {};
    const val = (hf) => (hf in ov ? (ov[hf] == null ? '' : ov[hf]) : (ctx[hf] != null ? ctx[hf] : ''));
    let inner = '';
    const numIn = (hf, ph, unit, label) => `<span class="h-label">${esc(label)}</span><input class="h-in" type="number" inputmode="decimal" min="0" step="any" placeholder="${esc(ph)}" data-hid="${item.id}" data-hf="${hf}" value="${val(hf)}" aria-label="${esc(label)} ${esc(unit)}"><span class="h-unit">${esc(unit)}</span>`;
    if (k === 'dims') {
      inner = `<span class="h-label">${esc(h.label || '가로×세로')}</span>
        <input class="h-in" type="number" inputmode="decimal" min="0" step="any" placeholder="가로" data-hid="${item.id}" data-hf="w" value="${val('w')}" aria-label="가로 cm">
        <span class="h-x">×</span>
        <input class="h-in" type="number" inputmode="decimal" min="0" step="any" placeholder="세로" data-hid="${item.id}" data-hf="h" value="${val('h')}" aria-label="세로 cm">
        <span class="h-unit">cm</span>`;
    } else if (k === 'len') inner = numIn('len', '길이', h.unit || 'cm', h.label || '길이');
    else if (k === 'liters') inner = numIn('liters', '용량', h.unit || 'L', h.label || '용량');
    else if (k === 'kg' || k === 'kgper') inner = numIn('kg', '무게', h.unit || 'kg', h.label || '무게');
    else if (k === 'inch') inner = numIn('inch', '인치', h.unit || '인치', h.label || '화면 크기');
    else if (k === 'm3') inner = numIn('m3', '용량', h.unit || '㎥', h.label || '용량');
    else if (k === 'pyeong') inner = numIn('pyeong', '평형', h.unit || '평', h.label || '평형');
    else if (k === 'm2') inner = numIn('m2', '면적', h.unit || '㎡', h.label || '면적') + (h.hint ? `<span class="h-hint">${esc(h.hint)}</span>` : '');
    else if (k === 'tiers') {
      const opts = (h.options || [4, 5, 6]).slice().sort((a, b) => a - b);
      const cur = ctx.tiers;
      const on = (n) => cur != null && (n <= 3 ? cur <= 3 : Math.round(cur) === n);
      inner = `<span class="h-label">단수</span>` +
        `<button class="h-chip${on(3) ? ' is-on' : ''}" type="button" data-hchip="${item.id}" data-hf="tiers" data-hv="3">${esc(h.lowLabel || '3단 이하')}</button>` +
        opts.map(n => `<button class="h-chip${on(n) ? ' is-on' : ''}" type="button" data-hchip="${item.id}" data-hf="tiers" data-hv="${n}">${n}단</button>`).join('');
    } else if (k === 'persons' || k === 'sofa') {
      const opts = h.options || [1, 2, 3, 4];
      const cur = ctx.persons;
      const lbl = (n) => {
        if (item.id === 'table') return n <= 4 ? '4인용 이하' : '6인용';
        return n + '인용';
      };
      const on = (n) => {
        if (cur == null) return false;
        if (item.id === 'table') return n <= 4 ? cur <= 4 : cur >= 5;
        if (item.id === 'dolchim') return n === 2 ? cur >= 2 : cur <= 1;
        return Math.round(cur) === n;
      };
      inner = `<span class="h-label">인원</span>` + opts.map(n => `<button class="h-chip${on(n) ? ' is-on' : ''}" type="button" data-hchip="${item.id}" data-hf="persons" data-hv="${n}">${esc(lbl(n))}</button>`).join('');
    } else return '';
    return `<div class="ic-helper">${inner}</div>`;
  }

  function altsInner(item, ev) {
    const alts = ev.entries.filter(e => e.alt && e.price != null);
    if (!alts.length) return '';
    return `<span class="alts-label">다른 규격</span>` + alts.map(e =>
      `<button class="alt-chip" type="button" data-alt="${item.id}" data-spec="${esc(e.spec || e.label)}" data-price="${e.price}" data-label="${esc(e.label)}">${esc(e.label)} <b>${won(e.price)}원</b></button>`
    ).join('');
  }

  function renderResults() {
    const host = $('#results');
    const q = S.parsed;
    if (!q.textNorm) {
      host.innerHTML = `<div class="card empty-card"><p class="res-hint">품목 이름도 함께 적어 주세요. 예) <b>냉장고 400L</b> · <b>거울 75×105</b> · <b>목재 5kg</b></p></div>`;
      return;
    }
    let list = S.results;
    if (S.cat !== 'all') list = list.filter(i => i.cat === S.cat);
    if (!list.length) {
      const catTxt = S.cat !== 'all' ? ` 「${esc(catName(S.cat))}」 분류 안에서` : '';
      host.innerHTML = `<div class="card empty-card"><p class="res-hint">「${esc(S.q)}」에 맞는 품목을${catTxt} 찾지 못했어요. ${S.cat !== 'all' ? '분류를 <b>전체</b>로 바꾸거나, ' : ''}2번 전체 기준표에서 찾아보거나, 담은 목록의 <b>＋ 직접 추가</b>로 넣어 주세요.</p></div>`;
      return;
    }
    host.innerHTML = `<div class="res-head">검색 결과 <b>${list.length}</b>개${S.cat !== 'all' ? ' · ' + esc(catName(S.cat)) + ' 분류' : ''}</div><div class="res-grid">${list.map(itemCardHTML).join('')}</div>`;
  }

  function patchCard(id) {
    const card = $(`.item-card[data-id="${id}"]`);
    if (!card) return;
    const item = byId(id);
    const ctx = buildCtx(item, S.parsed, S.ov[id]);
    const ev = evaluateItem(item, ctx);
    card.querySelector('[data-panel]').innerHTML = panelHTML(item, ctx, ev);
    const altsEl = card.querySelector('[data-alts]');
    const ah = altsInner(item, ev);
    altsEl.innerHTML = ah; altsEl.hidden = !ah;
    refreshHelperChips(card, item, ctx);
  }
  function refreshHelperChips(card, item, ctx) {
    $$('.h-chip', card).forEach(ch => {
      const hf = ch.dataset.hf, n = Number(ch.dataset.hv);
      let on = false;
      if (hf === 'tiers') on = ctx.tiers != null && (n <= 3 ? ctx.tiers <= 3 : Math.round(ctx.tiers) === n);
      else if (hf === 'persons') {
        const cur = ctx.persons;
        if (cur == null) on = false;
        else if (item.id === 'table') on = n <= 4 ? cur <= 4 : cur >= 5;
        else if (item.id === 'dolchim') on = n === 2 ? cur >= 2 : cur <= 1;
        else on = Math.round(cur) === n;
      }
      ch.classList.toggle('is-on', on);
    });
  }
  function refreshCard(id) {
    const card = $(`.item-card[data-id="${id}"]`);
    if (!card) return;
    const item = byId(id);
    card.outerHTML = itemCardHTML(item);
  }

  /* ───────────────────────── 5. 담은 목록 ───────────────────────── */
  function cartKey(c) { return [c.id, c.spec, c.price].join('||'); }
  function totalPoints() { return S.cart.reduce((n, c) => n + c.qty, 0); }
  function totalSum() { return S.cart.reduce((n, c) => n + c.price * c.qty, 0); }

  function addToCart(e) {
    const key = cartKey(e);
    const found = S.cart.find(c => c.key === key);
    if (found) found.qty += 1;
    else {
      const c = { key: key, id: e.id, name: e.name, spec: e.spec || '', price: Number(e.price), qty: 1, src: e.src || 'print', confirm: !!e.confirm, custom: !!e.custom };
      c.key = cartKey(c);
      S.cart.push(c);
    }
    afterCartChange();
  }

  function renderCart() {
    const host = $('#cartList'), empty = $('#cartEmpty'), legend = $('#cartLegend');
    $('#cartCountPill').textContent = totalPoints();
    if (!S.cart.length) { host.innerHTML = ''; empty.hidden = false; legend.hidden = true; return; }
    empty.hidden = true; legend.hidden = false;
    host.innerHTML = S.cart.map(c => {
      const badges = (c.src === 'hand' ? ' <span class="badge-add">추가</span>' : '') + (c.custom ? ' <span class="badge-add">직접</span>' : '') + (c.confirm ? ' <span class="badge-confirm">확인 필요</span>' : '');
      const editable = (c.src === 'hand' || c.custom) ? ' is-edit' : '';
      return `<div class="cart-row" data-key="${esc(c.key)}">
        <div class="cr-main"><div class="cr-name">${esc(c.name)}${badges}</div><div class="cr-spec">${esc(c.spec)}</div></div>
        <button class="cr-price${editable}" type="button" data-editprice="${esc(c.key)}" title="${editable ? '금액 수정' : ''}">${won(c.price)}</button>
        <div class="cr-step"><button class="st-btn" type="button" data-dec="${esc(c.key)}" aria-label="빼기">−</button><span class="cr-qty">${c.qty}</span><button class="st-btn" type="button" data-inc="${esc(c.key)}" aria-label="더하기">＋</button></div>
        <div class="cr-sub">${won(c.price * c.qty)}</div>
        <button class="cr-del" type="button" data-del="${esc(c.key)}" aria-label="${esc(c.name)} 빼기" title="이 품목 빼기">×</button>
      </div>`;
    }).join('');
  }

  function renderSummary() {
    const pts = totalPoints(), sum = totalSum();
    $('#rcCount').textContent = `총 ${S.cart.length}품목 · ${pts}점`;
    $('#rcTotal').textContent = won(sum) + '원';
    $('#topCartText').textContent = `${S.cart.length}품목 · ${won(sum)}원`;
    $('#topCart').classList.toggle('is-on', S.cart.length > 0);
  }

  function receiptText(list) {
    if (!list.length) return '';
    const lines = ['[수성구 대형폐기물 수수료]'];
    list.forEach((c, i) => lines.push(`${i + 1}. ${c.name}${c.spec ? ' (' + c.spec + ')' : ''} ${won(c.price)}원 × ${c.qty} = ${won(c.price * c.qty)}원`));
    lines.push('');
    lines.push(`합계 ${list.length}품목 ${list.reduce((n, c) => n + c.qty, 0)}점 · ${won(list.reduce((n, c) => n + c.price * c.qty, 0))}원`);
    const conf = list.filter(c => c.confirm);
    if (conf.length) lines.push('※ 확인 필요: ' + conf.map(c => c.name + (c.spec ? '(' + c.spec + ')' : '')).join(', '));
    return lines.join('\n');
  }

  async function copyText(t) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) { /* fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch (e) { return false; }
  }

  /* ───────────────────────── 6. 저장·내역 ───────────────────────── */
  function saveCart() { try { localStorage.setItem(LS_CART, JSON.stringify(S.cart)); } catch (e) { } }
  function saveSaved() { try { localStorage.setItem(LS_SAVED, JSON.stringify(S.saved)); } catch (e) { } }
  function stillConfirm(id) {
    const it = byId(id);
    return !!(it && (it.confirm || (it.vars || []).some(v => v && v.confirm)));
  }
  function clearStaleConfirm(list) { (list || []).forEach(c => { if (c && c.confirm && !stillConfirm(c.id)) c.confirm = false; }); }
  function loadStorage() {
    try { const c = JSON.parse(localStorage.getItem(LS_CART) || '[]'); if (Array.isArray(c)) S.cart = c.filter(x => x && x.key && typeof x.price === 'number' && byId(x.id)); } catch (e) { }
    try { const s = JSON.parse(localStorage.getItem(LS_SAVED) || '[]'); if (Array.isArray(s)) S.saved = s.filter(x => x && x.id && Array.isArray(x.items)); } catch (e) { }
    clearStaleConfirm(S.cart);
    S.saved.forEach(r => clearStaleConfirm(r.items));
  }
  const pad2 = n => String(n).padStart(2, '0');
  function fmtDate(d) { return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
  function snapshot(label) { return { id: String(Date.now()) + '-' + Math.floor(Math.random() * 900 + 100), at: new Date().toISOString(), label: label || fmtDate(new Date()), items: JSON.parse(JSON.stringify(S.cart)), total: totalSum() }; }
  function sameItems(a, b) {
    const f = list => JSON.stringify(list.map(c => [c.id, c.spec, c.price, c.qty]));
    return f(a) === f(b);
  }
  function pushRecord(rec) { S.saved.unshift(rec); if (S.saved.length > 30) S.saved.length = 30; saveSaved(); }

  function renderSaved() {
    $('#savedCount').textContent = S.saved.length ? `${S.saved.length}건` : '0건';
    const host = $('#savedGrid');
    if (!S.saved.length) {
      host.innerHTML = `<div class="card empty-saved">저장한 내역이 없어요.<br>1 계산하기에서 품목을 담고 <b>이 내역 저장</b>을 누르면 여기에 보관돼요.</div>`;
      return;
    }
    host.innerHTML = S.saved.map(r => {
      const pts = r.items.reduce((n, c) => n + c.qty, 0);
      const total = r.items.reduce((n, c) => n + c.price * c.qty, 0);
      return `<div class="saved-card" data-sid="${esc(r.id)}">
        <div class="sv-head"><div><div class="sv-date">${esc(r.label)}</div><div class="sv-sub">${r.items.length}품목 · ${pts}점</div></div><div class="sv-total">${won(total)}원</div></div>
        <div class="sv-detail" hidden>${r.items.map((c, i) => `<div class="sv-line"><span>${i + 1}. ${esc(c.name)} <em>${esc(c.spec)}</em></span><b>${won(c.price)} × ${c.qty} = ${won(c.price * c.qty)}</b></div>`).join('')}</div>
        <div class="sv-actions">
          <button class="btn-small" type="button" data-svload="${esc(r.id)}">불러오기</button>
          <button class="btn-small" type="button" data-svcopy="${esc(r.id)}">복사</button>
          <button class="btn-small" type="button" data-svtoggle="${esc(r.id)}">내용 보기</button>
          <button class="btn-small btn-small--danger" type="button" data-svdel="${esc(r.id)}">삭제</button>
        </div>
      </div>`;
    }).join('');
  }

  /* ───────────────────────── 7. 검색 전 빠른 선택 / 분류 칩 ───────────────────────── */
  function renderQuickChips() {
    const list = ['냉장고', 'TV', '쇼파', '서랍장', '책장', '거울', '침대', '매트', '비데', '정수기', '병풍', '목재'];
    $('#quickChips').innerHTML = list.map(t => `<button class="chip qchip" type="button" data-q="${esc(t)}">${esc(t)}</button>`).join('');
  }

  function catChipsHTML(active) {
    return CATS.map(c => {
      const n = c.id === 'all' ? ITEMS.length : ITEMS.filter(i => i.cat === c.id).length;
      return `<button class="chip cat-chip${active === c.id ? ' is-on' : ''}" type="button" data-cat="${c.id}">${esc(c.name)} <span class="chip-n">${n}</span></button>`;
    }).join('');
  }
  function renderCatChips() {
    $('#catChips').innerHTML = catChipsHTML(S.cat);
  }

  function qpTileHTML(item) {
    let sub;
    if (item.vars.length === 1 && typeof item.vars[0].price === 'number') sub = won(item.vars[0].price) + '원';
    else if (item.vars.length === 1) sub = '금액 입력';
    else sub = '규격 ' + item.vars.length + '가지';
    return `<button class="qp-tile" type="button" data-qp="${esc(item.name)}"><span class="qp-name">${esc(item.name)}${item.src === 'hand' ? ' <span class="badge-add">추가</span>' : ''}</span><span class="qp-price">${sub}</span></button>`;
  }

  function renderQuick() {
    const host = $('#results');
    const cats = S.cat === 'all' ? CAT_ORDER : [S.cat];
    let blocks = '';
    cats.forEach(cid => {
      const list = ITEMS.filter(i => i.cat === cid).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      if (!list.length) return;
      blocks += `<div class="card qp-card">
        <div class="qp-head"><span class="qp-title">${esc(catName(cid))}</span><span class="qp-count">${list.length}품목</span></div>
        <div class="qp-grid">${list.map(qpTileHTML).join('')}</div>
      </div>`;
    });
    host.innerHTML = `<p class="qp-intro">품목 이름을 누르면 규격과 금액을 골라 담을 수 있어요. 검색창에 <b>이름·길이·무게·용량</b>을 직접 적어도 됩니다. <span class="tip-key">검색창 <b>/</b> 또는 <b>Ctrl+K</b></span></p>${blocks}`;
  }

  function renderLeft() {
    if (!S.q.trim()) renderQuick();
    else renderResults();
  }

  /* ───────────────────────── 8. 전체 기준표 ───────────────────────── */
  function matchTableItem(item, tq) {
    if (norm(item.name).includes(tq)) return true;
    if ((item.aliases || []).some(a => norm(a).includes(tq))) return true;
    if ((item.vars || []).some(v => norm(v.label).includes(tq) || norm(v.spec || '').includes(tq))) return true;
    if (item.note && norm(item.note).includes(tq)) return true;
    return false;
  }

  function tblItemRowsHTML(item) {
    const n = item.vars.length || 1;
    const badgeAdd = item.src === 'hand' ? ' <span class="badge-add">추가</span>' : '';
    const nameCell = `<td class="t-name" rowspan="${n}"><div class="t-name-in">${esc(item.name)}${badgeAdd}</div></td>`;
    const catCell = `<td class="t-cat" rowspan="${n}">${esc(catName(item.cat))}</td>`;
    const noteInner = item.note
      ? `<span class="t-note" title="${esc(item.note)}">${esc(item.note)}</span>`
      : (item.src === 'hand' ? '<span class="t-note-none">손글씨 추가 항목</span>' : '<span class="t-note-none">—</span>');
    const noteCell = `<td class="t-note-cell" rowspan="${n}">${noteInner}</td>`;
    let html = '';
    item.vars.forEach((v, i) => {
      const priceNull = v.price == null;
      html += `<tr class="tbl-row" data-tid="${item.id}" data-tv="${i}">` +
        (i === 0 ? nameCell + catCell : '') +
        `<td class="t-spec">${esc(v.label)}</td>` +
        `<td class="t-price">${priceNull ? '<span class="badge-confirm">확인 필요</span>' : won(v.price) + '원'}</td>` +
        (i === 0 ? noteCell : '') +
        `<td class="t-add-cell"><button class="tbl-add" type="button" data-tadd="${item.id}" data-tv="${i}"${priceNull ? ' disabled title="계산하기에서 금액을 입력해 주세요"' : ''}>담기</button></td>` +
        `</tr>`;
    });
    return html;
  }

  function renderTable() {
    $('#tableCatChips').innerHTML = catChipsHTML(S.tableCat);
    $$('.seg2-btn').forEach(b => b.classList.toggle('is-on', b.dataset.mode === S.tableMode));
    const tq = norm(S.tq);
    const items = ITEMS.filter(i => (S.tableCat === 'all' || i.cat === S.tableCat) && (!tq || matchTableItem(i, tq)));
    let html = '';
    let shown = 0;
    if (S.tableMode === 'abc') {
      const sorted = items.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      sorted.forEach(it => { html += tblItemRowsHTML(it); shown += it.vars.length; });
    } else {
      CAT_ORDER.forEach(cid => {
        const list = items.filter(i => i.cat === cid).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        if (!list.length) return;
        html += `<tr class="grp-row"><td colspan="6">${esc(catName(cid))}<span class="grp-n">${list.length}품목 · ${list.reduce((n, i) => n + i.vars.length, 0)}규격</span></td></tr>`;
        list.forEach(it => { html += tblItemRowsHTML(it); shown += it.vars.length; });
      });
    }
    $('#tblBody').innerHTML = html;
    $('#tblEmpty').hidden = items.length > 0;
    $('#tbl').style.display = items.length ? '' : 'none';
    const cnt = tq ? `검색 ${items.length}품목 · ${shown}규격` : `${items.length}품목 · ${items.reduce((n, i) => n + i.vars.length, 0)}규격`;
    $('#tableCount').textContent = cnt;
  }

  /* ───────────────────────── 9. 탭·이벤트 ───────────────────────── */
  function setTab(n) {
    S.tab = n;
    $$('.tab').forEach(b => { const on = Number(b.dataset.tab) === n; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    [1, 2, 3].forEach(i => { $('#panel' + i).hidden = (i !== n); });
    window.scrollTo(0, 0);
    if (n === 2) renderTable();
    if (n === 3) renderSaved();
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2100);
  }

  function onQuery(val) {
    S.q = String(val || '');
    S.parsed = parseQuery(S.q);
    S.ov = {};
    $('#qClear').hidden = !S.q;
    $('#kbdHint').hidden = !!S.q;
    S.results = searchItems(S.parsed);
    renderLeft();
  }

  function addSelected(itemId, amountOverride) {
    const item = byId(itemId); if (!item) return;
    const ctx = buildCtx(item, S.parsed, S.ov[itemId]);
    const ev = evaluateItem(item, ctx);
    const e = ev.selected;
    if (!e) { toast('규격을 먼저 골라 주세요'); return; }
    if (e.price == null && (amountOverride == null || !(amountOverride > 0))) { toast('현장 금액을 입력해 주세요'); return; }
    const price = e.price == null ? Math.round(amountOverride) : e.price;
    const spec = e.price == null ? '현장 입력' : (e.spec || e.label);
    addToCart({ id: item.id, name: item.name, spec: spec, price: price, src: item.src, confirm: !!(e.confirm || e.price == null) });
    toast(`담았어요 — ${item.name} ${e.price == null ? won(price) + '원' : e.label + ' ' + won(price) + '원'}`);
  }

  function addAlt(el) {
    const item = byId(el.dataset.alt); if (!item) return;
    const price = Number(el.dataset.price);
    addToCart({ id: item.id, name: item.name, spec: el.dataset.spec || el.dataset.label, price: price, src: item.src, confirm: item.confirm });
    toast(`담았어요 — ${item.name} ${el.dataset.label} ${won(price)}원`);
  }

  function addVariantFromTable(tid, vi, tr) {
    const item = byId(tid); if (!item) return;
    const v = item.vars[vi]; if (!v) return;
    if (v.price == null) {
      toast('금액이 적혀 있지 않아요 — 계산하기에서 금액을 입력해 주세요');
      setTab(1);
      $('#q').value = item.name; onQuery(item.name);
      const inp = $('.amt-in'); if (inp) inp.focus();
      return;
    }
    addToCart({ id: item.id, name: item.name, spec: v.spec || v.label, price: v.price, src: item.src, confirm: !!item.confirm });
    if (tr) { tr.classList.add('is-added'); setTimeout(() => tr.classList.remove('is-added'), 650); }
    toast(`담았어요 — ${item.name} ${v.label} ${won(v.price)}원`);
  }

  function afterCartChange() {
    saveCart(); renderCart(); renderSummary();
    if (S.tab === 3) renderSaved();
  }

  function bind() {
    // 탭
    $$('.tab').forEach(b => b.addEventListener('click', () => setTab(Number(b.dataset.tab))));
    $('#topCart').addEventListener('click', () => {
      if (S.tab !== 1) setTab(1);
      // 1단으로 접히는 폭에서는 영수증 패널이 아래에 있으므로 그 위치로 안내
      if (window.innerWidth <= 1024) $('#receiptPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 검색
    const qEl = $('#q');
    qEl.addEventListener('input', () => onQuery(qEl.value));
    $('#qClear').addEventListener('click', () => { qEl.value = ''; onQuery(''); qEl.focus(); });
    $('#quickChips').addEventListener('click', e => {
      const ch = e.target.closest('.qchip'); if (!ch) return;
      qEl.value = ch.dataset.q; onQuery(ch.dataset.q);
    });
    $('#catChips').addEventListener('click', e => {
      const ch = e.target.closest('.cat-chip'); if (!ch) return;
      S.cat = ch.dataset.cat; renderCatChips(); renderLeft();
    });
    $('#results').addEventListener('click', e => {
      const qp = e.target.closest('.qp-tile');
      if (qp) { qEl.value = qp.dataset.qp; onQuery(qp.dataset.qp); qEl.focus(); return; }
    });

    // 결과 카드: 담기 / 현장 금액 담기 / 다른 규격 칩 / 도우미 입력
    const res = $('#results');
    res.addEventListener('click', e => {
      const add = e.target.closest('[data-add]');
      if (add) { addSelected(add.dataset.add); return; }
      const addAmt = e.target.closest('[data-addamount]');
      if (addAmt) {
        const id = addAmt.dataset.addamount;
        const inp = $(`.amt-in[data-amount="${id}"]`, res);
        const v = parseInt(String(inp ? inp.value : '').replace(/[^0-9]/g, ''), 10);
        if (!(v > 0)) { toast('현장 금액을 입력해 주세요'); if (inp) inp.focus(); return; }
        addSelected(id, v);
        return;
      }
      const alt = e.target.closest('.alt-chip');
      if (alt) { addAlt(alt); return; }
      const hc = e.target.closest('.h-chip');
      if (hc) {
        const id = hc.dataset.hchip, hf = hc.dataset.hf;
        S.ov[id] = S.ov[id] || {};
        S.ov[id][hf] = Number(hc.dataset.hv);
        refreshCard(id);
        return;
      }
    });
    res.addEventListener('input', e => {
      const el = e.target.closest('.h-in'); if (!el) return;
      const id = el.dataset.hid, hf = el.dataset.hf;
      S.ov[id] = S.ov[id] || {};
      S.ov[id][hf] = el.value === '' ? '' : Number(el.value);
      patchCard(id);
    });
    res.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const el = e.target;
      if (el.classList.contains('amt-in')) {
        e.preventDefault();
        const btn = $(`[data-addamount="${el.dataset.amount}"]`, res); if (btn) btn.click();
      } else if (el.classList.contains('h-in')) {
        e.preventDefault();
        const card = el.closest('.item-card');
        const addBtn = card && $('[data-add]', card);
        if (addBtn) addBtn.click();
      }
    });

    // 담은 목록: 수량 증감·행 삭제·단가 수정
    $('#cartList').addEventListener('click', e => {
      const inc = e.target.closest('[data-inc]');
      if (inc) { const c = S.cart.find(x => x.key === inc.dataset.inc); if (c) { c.qty += 1; afterCartChange(); } return; }
      const dec = e.target.closest('[data-dec]');
      if (dec) {
        const i = S.cart.findIndex(x => x.key === dec.dataset.dec);
        if (i >= 0) {
          if (S.cart[i].qty > 1) S.cart[i].qty -= 1;
          else { const nm = S.cart[i].name; S.cart.splice(i, 1); toast(`${nm} 뺐어요`); }
          afterCartChange();
        }
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del) {
        const i = S.cart.findIndex(x => x.key === del.dataset.del);
        if (i >= 0) { const nm = S.cart[i].name; S.cart.splice(i, 1); afterCartChange(); toast(`${nm} 뺐어요`); }
        return;
      }
      const ed = e.target.closest('[data-editprice]');
      if (ed && ed.classList.contains('is-edit')) {
        const c = S.cart.find(x => x.key === ed.dataset.editprice); if (!c) return;
        const raw = window.prompt('단가(원)를 입력하세요. 현장 금액으로 고칠 수 있어요.', String(c.price));
        if (raw == null) return;
        const v = parseInt(String(raw).replace(/[^0-9]/g, ''), 10);
        if (!(v >= 0)) { toast('숫자로 입력해 주세요'); return; }
        c.price = v; c.key = cartKey(c);
        const dup = S.cart.find(x => x !== c && x.key === c.key);
        if (dup) { dup.qty += c.qty; S.cart = S.cart.filter(x => x !== c); }
        toast('단가를 고쳤어요');
        afterCartChange();
      }
    });

    // 직접 추가
    $('#addToggle').addEventListener('click', () => {
      const f = $('#addForm');
      f.hidden = !f.hidden;
      $('#addToggle').setAttribute('aria-expanded', String(!f.hidden));
      $('#addToggle').textContent = f.hidden ? '＋ 직접 추가' : '− 직접 추가 닫기';
      if (!f.hidden) $('#addName').focus();
    });
    $('#addBtn').addEventListener('click', () => {
      const name = $('#addName').value.trim();
      const price = parseInt(String($('#addPrice').value).replace(/[^0-9]/g, ''), 10);
      if (!name) { toast('품목 이름을 적어 주세요'); $('#addName').focus(); return; }
      if (!(price >= 0) || isNaN(price)) { toast('금액을 숫자로 적어 주세요'); $('#addPrice').focus(); return; }
      addToCart({ id: 'custom-' + Date.now(), name: name, spec: '직접 추가', price: price, src: 'custom', custom: true });
      toast(`담았어요 — ${name} ${won(price)}원`);
      $('#addName').value = ''; $('#addPrice').value = '';
    });
    $('#addName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#addBtn').click(); } });
    $('#addPrice').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#addBtn').click(); } });

    // 영수증 패널 버튼
    $('#copyBtn').addEventListener('click', async () => {
      if (!S.cart.length) { toast('담은 품목이 없어요'); return; }
      const ok = await copyText(receiptText(S.cart));
      toast(ok ? '내역을 복사했어요 — 문자·카톡에 붙여넣기 하세요' : '복사가 안 됐어요. 다시 시도해 주세요');
    });
    $('#saveTopBtn').addEventListener('click', () => {
      if (!S.cart.length) { toast('담은 품목이 없어요'); return; }
      pushRecord(snapshot());
      toast('내역을 저장했어요 — 3 저장한 내역에서 볼 수 있어요');
    });
    $('#resetBtn').addEventListener('click', () => {
      if (!S.cart.length) { toast('이미 비어 있어요'); return; }
      pushRecord(snapshot('비우기 전 ' + fmtDate(new Date())));
      S.cart = []; afterCartChange();
      toast('목록을 비웠어요 — 비우기 전 내역은 3 저장한 내역에 남겨 두었어요');
    });

    // 전체 기준표
    $('#tableCatChips').addEventListener('click', e => {
      const ch = e.target.closest('.cat-chip'); if (!ch) return;
      S.tableCat = ch.dataset.cat; renderTable();
    });
    $$('.seg2-btn').forEach(b => b.addEventListener('click', () => { S.tableMode = b.dataset.mode; renderTable(); }));
    $('#tq').addEventListener('input', () => { S.tq = $('#tq').value; renderTable(); });
    $('#tblBody').addEventListener('click', e => {
      const tr = e.target.closest('tr.tbl-row'); if (!tr) return;
      addVariantFromTable(tr.dataset.tid, Number(tr.dataset.tv), tr);
    });

    // 저장한 내역
    $('#savedGrid').addEventListener('click', async e => {
      const load = e.target.closest('[data-svload]');
      if (load) {
        const rec = S.saved.find(r => r.id === load.dataset.svload); if (!rec) return;
        if (S.cart.length && !sameItems(S.cart, rec.items)) pushRecord(snapshot('덮어쓰기 전 ' + fmtDate(new Date())));
        S.cart = rec.items.map(c => Object.assign({}, c, { key: cartKey(c) }));
        saveCart(); renderCart(); renderSummary(); renderSaved(); setTab(1);
        toast('저장한 내역을 불러왔어요 — 1 계산하기에서 확인하세요');
        return;
      }
      const cp = e.target.closest('[data-svcopy]');
      if (cp) {
        const rec = S.saved.find(r => r.id === cp.dataset.svcopy); if (!rec) return;
        const ok = await copyText(receiptText(rec.items));
        toast(ok ? '내역을 복사했어요' : '복사가 안 됐어요');
        return;
      }
      const tg = e.target.closest('[data-svtoggle]');
      if (tg) {
        const card = tg.closest('.saved-card'); const d = $('.sv-detail', card);
        if (d) { d.hidden = !d.hidden; tg.textContent = d.hidden ? '내용 보기' : '내용 접기'; }
        return;
      }
      const del = e.target.closest('[data-svdel]');
      if (del) {
        S.saved = S.saved.filter(r => r.id !== del.dataset.svdel);
        saveSaved(); renderSaved(); toast('저장한 내역을 삭제했어요');
      }
    });

    // 단축키: / 또는 Ctrl+K → 검색창 포커스, Esc → 지우기
    document.addEventListener('keydown', e => {
      const ae = document.activeElement;
      const typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (S.tab !== 1) setTab(1);
        const q = $('#q'); q.focus(); q.select();
        return;
      }
      if (e.key === '/' && !typing) {
        e.preventDefault();
        if (S.tab === 2) { const t = $('#tq'); t.focus(); t.select(); return; }
        if (S.tab !== 1) setTab(1);
        const q = $('#q'); q.focus(); q.select();
        return;
      }
      if (e.key === 'Escape') {
        if (ae === qEl) {
          if (qEl.value) { qEl.value = ''; onQuery(''); } else qEl.blur();
        } else if (ae === $('#tq')) {
          if ($('#tq').value) { $('#tq').value = ''; S.tq = ''; renderTable(); } else $('#tq').blur();
        }
      }
    });
  }

  function init() {
    loadStorage();
    renderQuickChips();
    renderCatChips();
    bind();
    renderCart();
    renderSummary();
    setTab(1);
    renderLeft();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // 테스트·디버그용
  window.__wastePc = { parseQuery: parseQuery, searchItems: searchItems, buildCtx: buildCtx, evaluateItem: evaluateItem, S: S };
})();
