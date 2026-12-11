/* 제품 출고 신청 (팀 살로몬 전용, 4단계) */
(function () {
  'use strict';
  var $ = TS.$, h = TS.h;
  var CATEGORY = '팀 살로몬';
  var METHODS = ['택배', '퀵', '묶음 퀵', '방문수령', '직접전달'];
  var ADDRESS_METHODS = ['택배', '퀵', '묶음 퀵'];
  var DRAFT_KEY = 'ts_order_draft', SHIP_KEY = 'ts_last_ship';
  var state = { step: 1, supportType: '지원', method: '택배', items: [], products: [], athletes: [], me: null, picked: null };
  var session = TS.Session.get();
  var isAthlete = session && session.role === 'athlete', isAdmin = session && session.role === 'admin';
  // 제품 신청은 로그인한 선수(또는 관리자)만 할 수 있습니다.
  if (!isAthlete && !isAdmin) { location.replace('login.html?next=order.html'); return; }

  TS.warmUp();

  // ── 초기 데이터: 캐시가 있으면 서버를 기다리지 않습니다 ──
  var CFG = window.APP_CONFIG || {};
  if (!CFG.PRODUCT_NAMES_URL) CFG.PRODUCT_NAMES_URL = 'data/product-names.json';   // 예전 config.js 를 그대로 둬도 동작
  if (!Array.isArray(CFG.HIDE_SEASONS)) CFG.HIDE_SEASONS = ['27'];
  /** 한글 제품명 사전 (없거나 못 받아도 신청은 그대로 진행) */
  var namesP = fetch(CFG.PRODUCT_NAMES_URL).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  // 저장된 목록이 있으면 바로 그리고(최대 하루 전 것까지), 2분이 지났으면 최신 목록을 뒤에서 받아 바꿔 끼웁니다.
  // 재고는 제출할 때 서버가 다시 확인하므로 잠깐 오래된 목록이어도 잘못 신청되지 않습니다.
  var PRODUCTS_FRESH = 2 * 60 * 1000, ME_FRESH = 60 * 1000;
  var cachedProducts = TS.Cache.peek('products', 864e5), cachedMe = isAthlete ? TS.Cache.peek('me', 6 * 3600e3) : null;
  var productsP = cachedProducts ? Promise.resolve(cachedProducts) : TS.cached('products', { fresh: PRODUCTS_FRESH });
  var meP = !isAthlete ? Promise.resolve(null) : cachedMe ? Promise.resolve(cachedMe) : TS.cached('me', { fresh: ME_FRESH });
  Promise.all([
    Promise.all([productsP, namesP]).then(function (x) { return TSSearch.prepare(x[0], x[1], CFG.HIDE_SEASONS); }),
    meP
  ]).then(function (r) {
    if (cachedProducts && TS.Cache.age('products') > PRODUCTS_FRESH) setTimeout(refreshProducts, 0);
    if (cachedMe && TS.Cache.age('me') > ME_FRESH) setTimeout(refreshMe, 0);
    state.products = r[0]; state.me = r[1];
    return isAthlete ? [] : TS.cached('publicAthletes', { fresh: 10 * 60 * 1000 });
  }).then(function (athletes) {
    state.athletes = (athletes || []).slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'ko'); });
    buildStep1(); buildStep2(); buildStep3();
    var restored = restoreDraft();
    $('#loading').hidden = true;
    go(restored && state.items.length && athleteId() ? 2 : 1, true);
  }).catch(function (e) {
    if (TS.handleAuth(e)) return;
    TS.clear($('#loading')).className = 'empty';
    $('#loading').textContent = e.message;
  });

  // ── 단계 이동 (앞으로는 오른쪽에서, 뒤로는 왼쪽에서 들어오는 효과) ──
  function go(n, first) {
    var back = n < state.step;
    state.step = n;
    document.querySelectorAll('[data-step]').forEach(function (f) {
      var show = Number(f.dataset.step) === n;
      f.hidden = !show;
      if (show && !first) TS.animate(f, back ? 'slide-back' : 'slide-in');
    });
    document.querySelectorAll('.steps li').forEach(function (s, i) {
      s.classList.toggle('on', i < n); s.classList.toggle('now', i === n - 1);
      if (i === n - 1) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current');
    });
    if (n === 3 && typeof loadPostcode === 'function') setTimeout(function () { loadPostcode().catch(function () {}); }, 300);
    if (!first) window.scrollTo({ top: 0, behavior: 'smooth' });
    saveDraft();
  }
  document.querySelectorAll('[data-prev]').forEach(function (b) { b.addEventListener('click', function () { go(state.step - 1); }); });

  function add(el) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) el.appendChild(arguments[i]); return el; }
  function err(form, msg) { var e = form.querySelector('.err'); e.textContent = msg || ''; e.hidden = !msg; if (msg) TS.animate(e, 'shake'); return !msg; }
  function radioChips(box, values, current, onPick) {
    TS.clear(box);
    values.forEach(function (v) {
      box.appendChild(h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(v === current), 'aria-pressed': String(v === current),
        onclick: function (e) {
          box.querySelectorAll('.chip').forEach(function (c) { c.setAttribute('aria-pressed', 'false'); c.setAttribute('aria-checked', 'false'); });
          e.currentTarget.setAttribute('aria-pressed', 'true'); e.currentTarget.setAttribute('aria-checked', 'true');
          onPick(v);
        } }, v));
    });
  }

  // ── 한도 (로그인한 선수만: 진행 중 계약의 잔여 한도 합계) ──
  function limitInfo() {
    if (!state.me || !state.me.contracts) return null;
    var today = TS.todayKST(), act = state.me.contracts.filter(function (c) { return c.start <= today && c.end >= today; });
    if (!act.length) return null;
    var remain = 0, limit = 0; act.forEach(function (c) { remain += c.remaining; limit += c.limit; });
    return { remain: remain, limit: limit, names: act.map(function (c) { return c.name; }).join(', ') };
  }
  function cartSum() { return state.items.reduce(function (s, i) { return s + i.p.price * i.qty; }, 0); }

  // ── 1단계: 선수 확인 ──
  function buildStep1() {
    if (isAthlete) {
      var p = state.me.profile, li = limitInfo();
      $('#meBox').hidden = false;
      add(TS.clear($('#meBox')),
        h('div', { class: 'row' }, h('div', null, h('div', { class: 'title' }, p.name + ' 선수'), h('div', { class: 'muted' }, p.id + ' · 본인 이름으로 신청합니다')),
          h('span', { class: 'badge dark' }, CATEGORY)),
        li ? h('div', { class: 'meta' }, h('span', null, '잔여 지원 한도 ', h('b', null, TS.won(li.remain))), h('span', null, li.names)) : null);
    } else {
      $('#pickBox').hidden = false;
      var sel = $('#athleteSel'), names = {};
      state.athletes.forEach(function (a) { names[a.name] = (names[a.name] || 0) + 1; });
      sel.appendChild(h('option', { value: '' }, '선수 이름을 선택하세요'));
      state.athletes.forEach(function (a) { sel.appendChild(h('option', { value: a.id }, names[a.name] > 1 ? a.name + ' (' + a.id + ')' : a.name)); });
      sel.addEventListener('change', function () { prefillShipping(); saveDraft(); });
    }
    radioChips($('#supportChips'), ['지원', '구매'], state.supportType, function (v) { state.supportType = v; renderLimitBar(); saveDraft(); });
  }
  function athleteId() { return isAthlete ? state.me.profile.id : $('#athleteSel').value; }
  function athleteName() {
    if (isAthlete) return state.me.profile.name;
    var a = state.athletes.filter(function (x) { return x.id === $('#athleteSel').value; })[0];
    return a ? a.name : '';
  }
  $('#step1').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!athleteId()) return err(e.target, '선수 이름을 선택하세요.');
    err(e.target, ''); prefillShipping(); go(2);
  });

  // ── 2단계: 제품 선택 ──
  function buildStep2() {
    var inp = $('#pName');
    inp.addEventListener('input', onType);
    inp.addEventListener('compositionend', onType);         // 한글 입력 마무리 시
    inp.addEventListener('focus', function () { if (inp.value.trim() && !state.picked) onType(); });
    inp.addEventListener('keydown', onKey);
    inp.addEventListener('blur', function () { setTimeout(closeList, 150); });
    $('#pColor').addEventListener('change', onColor);
    $('#pSize').addEventListener('change', showInfo);
    $('#addItem').addEventListener('click', addItem);
    document.querySelectorAll('[data-qty]').forEach(function (b) {
      b.addEventListener('click', function () {
        var q = $('#pQty'); q.value = Math.max(1, Math.min(99, (Math.floor(Number(q.value)) || 1) + Number(b.dataset.qty)));
      });
    });
    renderCart();
  }

  /** 제품 이미지 (없거나 불러오지 못하면 회색 빈칸) */
  function thumb(src, size, alt, ref) {
    var box = h('div', { class: 'thumb ' + (size || 'sm') });
    if (src && ref) box.appendChild(h('span', { class: 'ref', title: '같은 모델의 다른 컬러 사진일 수 있습니다' }, size === 'lg' ? '참고 이미지 · 컬러가 다를 수 있어요' : '참고'));
    if (src && /^https:\/\//.test(src)) {
      var img = h('img', { src: src, alt: alt || '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
      img.addEventListener('load', function () { box.classList.add('loaded'); });
      img.addEventListener('error', function () { img.remove(); box.classList.add('noimg'); });
      box.appendChild(img);
    } else box.classList.add('noimg');
    return box;
  }

  // ── 제품 검색 (한글 → 영문 매칭, 추천 목록) ──
  function key(s) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, '').toUpperCase(); }
  var suggest = [], active = -1, typeTimer;
  function onType() { clearTimeout(typeTimer); typeTimer = setTimeout(runSearch, 80); }   // 빠르게 칠 때 매 글자마다 계산하지 않음
  function runSearch() {
    state.picked = null;
    var q = $('#pName').value.trim();
    suggest = q ? TSSearch.search(state.products, q, 30) : [];
    active = suggest.length ? 0 : -1;
    renderList(q);
    var exact = suggest.filter(function (g) { return key(g.name) === key(q) || key(g.code) === key(q); });
    if (exact.length === 1) applyPick(exact[0], true); else fillOptions();
  }
  function renderList(q) {
    var ul = TS.clear($('#pList')), inp = $('#pName');
    if (!q) { closeList(); return; }
    if (!suggest.length) ul.appendChild(h('li', { class: 'none' }, '"' + q + '"에 맞는 제품이 없습니다. 다른 단어로 찾아보세요. (현재 신청 가능한 제품만 나옵니다)'));
    suggest.forEach(function (g, i) {
      ul.appendChild(h('li', { role: 'option', id: 'opt' + i, 'aria-selected': String(i === active),
        onmousedown: function (e) { e.preventDefault(); applyPick(g); } },
        thumb(g.img, 'sm', g.name, g.imgRef),
        h('div', { class: 'txt' },
          h('div', { class: 'n' }, g.name, g.ko ? h('span', { class: 'ko-name' }, g.ko) : null),
          h('div', { class: 's' }, [g.code, g.colors.join(', '), TS.won(g.price)].join(' · ')))));
    });
    ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
    if (active >= 0) inp.setAttribute('aria-activedescendant', 'opt' + active);
  }
  function closeList() { $('#pList').hidden = true; $('#pName').setAttribute('aria-expanded', 'false'); $('#pName').removeAttribute('aria-activedescendant'); }
  function onKey(e) {
    if ($('#pList').hidden || !suggest.length) { if (e.key === 'Enter') e.preventDefault(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + suggest.length) % suggest.length;
      renderList($('#pName').value.trim());
      var el = document.getElementById('opt' + active); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault(); if (active >= 0) applyPick(suggest[active]);
    } else if (e.key === 'Escape') { closeList(); }
  }
  function applyPick(g, keepOpen) {
    state.picked = { code: g.code, name: g.name };
    if (!keepOpen) { $('#pName').value = g.name; closeList(); }
    fillOptions();
    if (!keepOpen) $('#pColor').focus();
  }
  function matches() {
    if (state.picked) return state.products.filter(function (p) { return p.code === state.picked.code && p.name === state.picked.name; });
    var n = key($('#pName').value);
    if (!n) return [];
    var list = state.products.filter(function (p) { return key(p.name) === n; });
    if (!list.length) list = state.products.filter(function (p) { return key(p.code) === n; });
    return list;
  }
  function soldOut(p) { return p.stock !== null && p.stock !== undefined && p.stock !== '' && Number(p.stock) <= 0; }
  function fillOptions() {
    var list = matches(), colors = [];
    list.forEach(function (p) { if (colors.indexOf(p.color) < 0) colors.push(p.color); });
    var c = TS.clear($('#pColor')); c.disabled = !colors.length;
    colors.forEach(function (x) { c.appendChild(h('option', { value: x }, x)); });
    onColor();
  }
  function onColor() {
    var color = $('#pColor').value, s = TS.clear($('#pSize'));
    var list = matches().filter(function (p) { return p.color === color; });
    s.disabled = !list.length;
    list.forEach(function (p) { s.appendChild(h('option', { value: p.size, disabled: soldOut(p) }, p.size + (soldOut(p) ? ' (품절)' : ''))); });
    var firstOk = Array.prototype.filter.call(s.options, function (o) { return !o.disabled; })[0];
    if (firstOk) s.value = firstOk.value;
    showInfo();
  }
  function selected() {
    var color = $('#pColor').value, size = $('#pSize').value;
    return matches().filter(function (p) { return p.color === color && p.size === size; })[0];
  }
  var lastPreview = '';
  function showInfo() {
    var p = selected(), typed = $('#pName').value.trim(), any = p || matches()[0];
    var src = any && any.img ? any.img : '';
    if (src !== lastPreview) {                                     // 같은 사진이면 다시 그리지 않음 (깜빡임 방지)
      lastPreview = src;
      var pv = TS.clear($('#pPreview')); pv.hidden = !src;
      if (src) { pv.appendChild(thumb(src, 'lg', any.name, any.imgRef)); TS.animate(pv, 'fade-in'); }
    }
    $('#pInfo').textContent = p ? (p.ko ? p.ko + ' · ' : '') + '품번 ' + p.code + ' · 정상가 ' + TS.won(p.price)
      : typed && !matches().length ? '아래 추천 목록에서 제품을 골라 주세요.'
      : '한글로 검색해도 됩니다. 추천 목록에서 고르면 컬러·사이즈를 선택할 수 있습니다.';
  }
  function addItem() {
    var f = $('#step2'), p = selected(), qty = Math.floor(Number($('#pQty').value));
    if (!p) return err(f, '제품명, 컬러, 사이즈를 선택하세요.');
    if (soldOut(p)) return err(f, '품절된 사이즈입니다. 다른 사이즈를 골라 주세요.');
    if (!(qty >= 1 && qty <= 99)) return err(f, '수량은 1~99 사이로 입력하세요.');
    var already = state.items.filter(function (i) { return i.p === p; })[0];
    var total = qty + (already ? already.qty : 0);
    if (total > 99) return err(f, '한 제품은 99개까지 신청할 수 있습니다.');
    if (p.stock !== null && p.stock !== undefined && p.stock !== '' && total > Number(p.stock)) return err(f, '이 컬러·사이즈는 최대 ' + p.stock + '개까지 신청할 수 있습니다.');
    if (already) already.qty = total; else state.items.push({ p: p, qty: qty });
    err(f, ''); $('#pName').value = ''; state.picked = null; $('#pQty').value = 1; fillOptions();
    renderCart(already ? null : p); TS.toast('담았습니다 ✓'); saveDraft();
    $('#pName').focus();
  }
  function renderCart(added) {
    var box = TS.clear($('#cart'));
    if (!state.items.length) { box.appendChild(h('div', { class: 'empty' }, '담은 제품이 없습니다. 위에서 제품을 검색해 담아 주세요.')); renderLimitBar(); return; }
    state.items.forEach(function (it, idx) {
      box.appendChild(h('div', { class: 'card cart-card' + (it.p === added ? ' pop' : '') },
        h('div', { class: 'row' },
          h('div', { class: 'cart-item' }, thumb(it.p.img, 'md', it.p.name, it.p.imgRef),
            h('div', null, h('div', { class: 'title' }, it.p.name), it.p.ko ? h('div', { class: 'ko-sub' }, it.p.ko) : null,
              h('div', { class: 'muted' }, it.p.code + ' · ' + it.p.color + ' / ' + it.p.size))),
          h('b', { style: 'white-space:nowrap' }, TS.won(it.p.price * it.qty))),
        h('div', { class: 'row', style: 'align-items:center;margin-top:10px' },
          h('div', { class: 'stepper small' },
            h('button', { type: 'button', 'aria-label': '수량 줄이기', onclick: function () { changeQty(idx, -1); } }, '−'),
            h('span', { class: 'q' }, it.qty + '개'),
            h('button', { type: 'button', 'aria-label': '수량 늘리기', onclick: function () { changeQty(idx, 1); } }, '+')),
          h('button', { type: 'button', class: 'btn small ghost danger', onclick: function (e) {
            var card = e.currentTarget.closest('.card'); card.classList.add('leaving');
            setTimeout(function () { state.items.splice(idx, 1); renderCart(); saveDraft(); }, 160);
          } }, '빼기'))));
    });
    box.appendChild(h('div', { class: 'row', style: 'padding:10px 4px' }, h('b', null, '정상가 합계 · ' + state.items.reduce(function (s, i) { return s + i.qty; }, 0) + '개'), h('b', null, TS.won(cartSum()))));
    renderLimitBar();
  }
  function changeQty(idx, d) {
    var it = state.items[idx], n = it.qty + d;
    if (n < 1) return;
    if (n > 99 || (it.p.stock !== null && it.p.stock !== undefined && it.p.stock !== '' && n > Number(it.p.stock))) { TS.toast('더 담을 수 없습니다 (최대 ' + Math.min(99, Number(it.p.stock) || 99) + '개)', true); return; }
    it.qty = n; renderCart(); saveDraft();
  }
  /** 지원 신청이면: 이번 신청 후 남는 한도를 미리 보여 줌 (초과해도 신청은 가능, 담당자가 판단) */
  function renderLimitBar() {
    var bar = $('#limitBar'), li = limitInfo();
    if (!li || state.supportType !== '지원' || !state.items.length) { bar.hidden = true; return; }
    var after = li.remain - cartSum(), rate = li.limit > 0 ? Math.max(0, Math.min(1, (li.limit - after) / li.limit)) : 1;
    var level = after < 0 ? 'danger' : rate >= 0.8 ? 'warn' : '';
    bar.hidden = false;
    TS.clear(bar).className = 'card limit-bar ' + level;
    add(bar,
      h('div', { class: 'row' }, h('span', { class: 'muted' }, '이번 신청 후 잔여 한도'), h('b', null, TS.won(after))),
      h('div', { class: 'meter ' + level }, h('span', { style: 'width:' + Math.round(rate * 100) + '%' })),
      after < 0 ? h('div', { class: 'hint', style: 'color:var(--danger)' }, '지원 한도를 ' + TS.won(-after) + ' 넘습니다. 신청은 가능하며, 담당자가 확인 후 연락드립니다.') : null);
  }
  $('#step2').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!state.items.length) return err(e.target, '제품을 1개 이상 담아 주세요.');
    err(e.target, ''); go(3);
  });

  // ── 3단계: 배송 정보 ──
  function buildStep3() {
    radioChips($('#methodChips'), METHODS, state.method, function (m) { state.methodTouched = true; setMethod(m); });
    $('#phone').addEventListener('blur', function () { $('#phone').value = TS.phoneFmt($('#phone').value) || $('#phone').value; });
    $('#findAddr').addEventListener('click', findAddress);
    ['#recipient', '#phone', '#zip', '#address', '#address2', '#memo'].forEach(function (id) { $(id).addEventListener('input', saveDraftSoon); });
    prefillShipping();
  }
  function setMethod(m) { state.method = m; $('#addrBox').hidden = ADDRESS_METHODS.indexOf(m) < 0; saveDraft(); }
  function setMethodUI(m) { radioChips($('#methodChips'), METHODS, m, function (x) { state.methodTouched = true; setMethod(x); }); setMethod(m); }

  /** 이 기기에서 같은 선수로 마지막에 쓴 배송 정보를 빈칸에만 채움 */
  function prefillShipping() {
    var last = TS.store.get(TS.store.local, SHIP_KEY), id = athleteId();
    var fill = function (sel, v) { if (v && !$(sel).value) $(sel).value = v; };
    if (last && last.athleteId === id) {
      fill('#recipient', last.recipient); fill('#phone', last.phone); fill('#zip', last.zip); fill('#address', last.address); fill('#address2', last.address2);
      if (last.method && METHODS.indexOf(last.method) >= 0 && !state.methodTouched) setMethodUI(last.method);
    }
    if (isAthlete) { fill('#recipient', state.me.profile.name); fill('#phone', state.me.profile.phone); }
  }

  /**
   * 우편번호 검색 (카카오 우편번호 서비스, 무료·키 불필요)
   * 2026년 카카오 도메인 변경: t1.daumcdn.net → t1.kakaocdn.net, daum.Postcode → kakao.Postcode
   * 3단계(배송 정보)에 들어오면 미리 받아 두어, 버튼을 누르면 바로 열립니다.
   */
  var POSTCODE_URL = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
  function PostcodeCtor() { return (window.kakao && window.kakao.Postcode) || (window.daum && window.daum.Postcode) || null; }
  var postcodeP;
  function loadPostcode() {
    if (PostcodeCtor()) return Promise.resolve();
    return postcodeP || (postcodeP = new Promise(function (ok, no) {
      var sc = document.createElement('script');
      sc.src = POSTCODE_URL;
      sc.onload = function () { PostcodeCtor() ? ok() : (postcodeP = null, no(new Error('주소 검색을 불러오지 못했습니다. 주소를 직접 입력해 주세요.'))); }; sc.onerror = function () { postcodeP = null; no(new Error('주소 검색을 불러오지 못했습니다. 주소를 직접 입력해 주세요.')); };
      document.head.appendChild(sc);
    }));
  }
  function findAddress() {
    var btn = $('#findAddr'); btn.disabled = true;
    loadPostcode().then(function () {
      var wrap = h('div', { class: 'postcode' });
      var close = h('button', { type: 'button', class: 'btn small ghost' }, '닫기');
      var modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '주소 검색' },
        h('div', { class: 'sheet' }, h('div', { class: 'row', style: 'align-items:center;margin-bottom:10px' }, h('h3', { style: 'margin:0' }, '주소 검색'), close), wrap));
      function done() { modal.classList.add('closing'); setTimeout(function () { modal.remove(); }, 180); }
      close.addEventListener('click', done);
      document.body.appendChild(modal);
      var Postcode = PostcodeCtor();
      new Postcode({
        width: '100%', height: '100%',
        oncomplete: function (d) {
          var extra = d.buildingName && d.apartment === 'Y' ? ' (' + d.buildingName + ')' : '';
          $('#zip').value = d.zonecode; $('#address').value = (d.roadAddress || d.jibunAddress) + extra;
          done(); $('#address2').focus(); saveDraft();
        }
      }).embed(wrap);
    }).catch(function (e) { TS.toast(e.message, true); }).then(function () { btn.disabled = false; });
  }
  function fullAddress() { return [$('#address').value.trim(), $('#address2').value.trim()].filter(Boolean).join(' '); }
  function needsAddress() { return ADDRESS_METHODS.indexOf(state.method) >= 0; }

  $('#step3').addEventListener('submit', function (e) {
    e.preventDefault(); var f = e.target;
    $('#phone').value = TS.phoneFmt($('#phone').value) || $('#phone').value.trim();
    if (!$('#recipient').value.trim()) return err(f, '수령인을 입력하세요.');
    if (!/^[0-9\-+ ]{9,20}$/.test($('#phone').value.trim())) return err(f, '연락처를 정확히 입력하세요. (예: 010-1234-5678)');
    if (needsAddress() && (!$('#address').value.trim() || !$('#zip').value.trim())) return err(f, '[주소 검색]으로 주소와 우편번호를 입력하세요.');
    err(f, ''); renderReview(); go(4);
  });

  // ── 4단계: 최종 확인 ──
  function renderReview() {
    var box = TS.clear($('#review')), sum = cartSum(), li = limitInfo();
    function line(k, v) { return h('div', { class: 'review-line' }, h('span', null, k), h('b', null, v)); }
    box.appendChild(h('div', { class: 'card' },
      line('신청자', athleteName() + ' · ' + CATEGORY),
      line('지원 / 구매', state.supportType),
      line('제품', state.items.length + '종 · ' + state.items.reduce(function (s, i) { return s + i.qty; }, 0) + '개'),
      line('정상가 합계', TS.won(sum)),
      li && state.supportType === '지원' ? line('신청 후 잔여 한도', TS.won(li.remain - sum)) : null,
      line('수령인', $('#recipient').value.trim() + ' · ' + $('#phone').value.trim()),
      line('배송', state.method + (needsAddress() ? ' · (' + $('#zip').value.trim() + ') ' + fullAddress() : '')),
      $('#memo').value.trim() ? line('요청 메모', $('#memo').value.trim()) : null
    ));
    box.appendChild(h('ul', { class: 'lines review-items' }, state.items.map(function (it) {
      return h('li', null, h('div', null, h('b', null, it.p.name), h('div', { class: 'muted' }, (it.p.ko ? it.p.ko + ' · ' : '') + it.p.color + ' / ' + it.p.size + ' · ' + it.qty + '개')),
        h('div', { class: 'r' }, TS.won(it.p.price * it.qty)));
    })));
  }
  var submitting = false;
  $('#step4').addEventListener('submit', function (e) {
    e.preventDefault();
    if (submitting) return;                                   // 두 번 눌러 중복 신청되는 것 방지
    var f = e.target, btn = $('#submitBtn');
    submitting = true; btn.disabled = true; btn.classList.add('busy'); btn.textContent = '제출 중…';
    var ship = { recipient: $('#recipient').value.trim(), phone: $('#phone').value.trim(), method: state.method,
                 address: needsAddress() ? fullAddress() : '', zip: needsAddress() ? $('#zip').value.trim() : '' };
    var payload = {
      category: CATEGORY, athleteId: athleteId(), supportType: state.supportType, org: CATEGORY, applicant: athleteName(),
      items: state.items.map(function (i) { return { code: i.p.code, color: i.p.color, size: i.p.size, qty: i.qty }; }),
      shipping: ship, memo: $('#memo').value.trim()
    };
    TS.api('submitOrder', payload).then(function (r) {
      TS.store.set(TS.store.local, SHIP_KEY, { athleteId: payload.athleteId, recipient: ship.recipient, phone: ship.phone, method: ship.method,
        zip: $('#zip').value.trim(), address: $('#address').value.trim(), address2: $('#address2').value.trim() });
      clearDraft(); TS.Cache.drop('me'); TS.Cache.drop('products');
      showDone(r, payload);
    }).catch(function (x) {
      submitting = false; btn.disabled = false; btn.classList.remove('busy'); btn.textContent = '신청서 제출';
      if (TS.handleAuth(x) || /로그인/.test(x.message) && TS.handleAuth({ auth: true })) { saveDraft(); return; }
      if (/재고/.test(x.message)) { TS.Cache.drop('products'); refreshProducts(); }
      err(f, x.message);
    });
  });
  /** 한도·프로필을 최신으로 (화면은 이미 저장된 값으로 그려 둔 상태) */
  function refreshMe() {
    TS.cached('me', { fresh: ME_FRESH }).then(function (me) {
      state.me = me;
      if (typeof renderLimitBar === 'function') renderLimitBar();
    }).catch(function (e) { TS.handleAuth(e); });
  }
  function refreshProducts() {
    Promise.all([TS.cached('products'), namesP]).then(function (x) {
      var list = state.products = TSSearch.prepare(x[0], x[1], CFG.HIDE_SEASONS);
      state.items.forEach(function (it) {                     // 담은 제품의 재고 정보를 새 값으로 교체
        var p = list.filter(function (x) { return x.code === it.p.code && x.color === it.p.color && x.size === it.p.size; })[0];
        if (p) it.p = p;
      });
    }).catch(function () {});
  }
  function showDone(r, payload) {
    $('#orderNo').textContent = r.orderNo;
    $('#doneText').textContent = isAthlete ? '담당자 확인 후 보내 드립니다. 제품을 받으면 [내 주문 내역]에서 [받았어요]를 눌러 주세요.'
      : '담당자 확인 후 보내 드립니다. 선수 본인이 로그인해 제품을 받은 뒤 [주문 내역]에서 [받았어요]를 누르면 수령 완료로 바뀝니다.';
    $('#myOrders').hidden = !isAthlete;
    if (isAdmin) {                                             // 관리자만: 기존 입출고 대장에 붙여 넣을 데이터
      $('#adminCopy').hidden = false;
      $('#copyData').value = state.items.map(function (i) {
        return [r.orderNo, r.receivedAt, CATEGORY, payload.org, payload.applicant, i.p.name, i.p.code, i.p.color, i.p.size, i.qty, i.p.price, i.p.price * i.qty,
                payload.shipping.recipient, payload.shipping.phone, payload.shipping.address, payload.shipping.zip, payload.shipping.method].join('\t');
      }).join('\n');
    }
    document.querySelectorAll('[data-step], .steps, #draftNote').forEach(function (x) { x.hidden = true; });
    $('#done').hidden = false; TS.animate($('#done'), 'slide-in'); window.scrollTo({ top: 0 });
  }

  $('#copyBtn').addEventListener('click', function () {
    var t = $('#copyData');
    (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(function () { TS.toast('복사했습니다 ✓'); })
      .catch(function () { t.select(); document.execCommand('copy'); TS.toast('복사했습니다 ✓'); });
  });
  $('#newBtn').addEventListener('click', function () { location.reload(); });

  // ── 작성 중 내용 보관 (새로고침하거나 다른 화면에 다녀와도 그대로) ──
  var draftTimer;
  function saveDraftSoon() { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 300); }
  function saveDraft() {
    if (!state.products.length) return;
    TS.store.set(TS.store.session, DRAFT_KEY, {
      athleteId: isAthlete ? '' : $('#athleteSel').value, supportType: state.supportType, method: state.method,
      items: state.items.map(function (i) { return { code: i.p.code, name: i.p.name, color: i.p.color, size: i.p.size, qty: i.qty }; }),
      ship: { recipient: $('#recipient').value, phone: $('#phone').value, zip: $('#zip').value, address: $('#address').value, address2: $('#address2').value },
      memo: $('#memo').value
    });
  }
  function clearDraft() { TS.store.del(TS.store.session, DRAFT_KEY); }
  function restoreDraft() {
    var d = TS.store.get(TS.store.session, DRAFT_KEY);
    if (!d || !(d.items && d.items.length)) return false;
    var missing = 0;
    d.items.forEach(function (x) {
      var p = state.products.filter(function (p) { return p.code === x.code && p.name === x.name && p.color === x.color && p.size === x.size; })[0];
      if (p && !soldOut(p)) state.items.push({ p: p, qty: x.qty }); else missing++;
    });
    if (!isAthlete && d.athleteId) $('#athleteSel').value = d.athleteId;
    if (d.supportType) { state.supportType = d.supportType; radioChips($('#supportChips'), ['지원', '구매'], d.supportType, function (v) { state.supportType = v; renderLimitBar(); saveDraft(); }); }
    if (d.method) { setMethodUI(d.method); state.methodTouched = true; }
    Object.keys(d.ship || {}).forEach(function (k) { if (d.ship[k]) $('#' + k).value = d.ship[k]; });
    $('#memo').value = d.memo || '';
    renderCart();
    $('#draftNote').hidden = false;
    if (missing) TS.toast('품절·판매 종료된 ' + missing + '개 제품은 목록에서 빠졌습니다.', true);
    return true;
  }
  $('#resetDraft').addEventListener('click', function () { clearDraft(); location.reload(); });
})();
