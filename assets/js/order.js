/* 제품 출고 신청 (4단계) — '팀 살로몬' 선택 시 선수 목록에서 고르기 */
(function () {
  'use strict';
  var $ = TS.$, h = TS.h;
  var CATEGORIES = ['팀 살로몬', '스키협회', '셀럽 / 인플루언서', '기타'];
  var METHODS = ['택배', '퀵', '묶음 퀵', '방문수령', '직접전달'];
  var ADDRESS_METHODS = ['택배', '퀵', '묶음 퀵'];
  var state = { step: 1, category: '', supportType: '지원', method: '택배', items: [], products: [], athletes: [] };
  var session = TS.Session.get();
  var loggedAthlete = session && session.role === 'athlete';
  if (session) { $('#homeBtn').textContent = session.role === 'admin' ? '관리자 페이지' : '내 페이지'; $('#homeBtn').href = session.role === 'admin' ? 'admin.html' : 'athlete.html'; }

  // ── 초기 데이터 ──
  Promise.all([
    TS.api('products'),
    TS.api('publicAthletes'),
    loggedAthlete ? TS.api('me').catch(function () { return null; }) : Promise.resolve(null)
  ]).then(function (r) {
    state.products = r[0]; state.athletes = r[1].sort(function (a, b) { return a.name.localeCompare(b.name, 'ko'); });
    var me = r[2];
    buildStep1(me); buildStep2(); buildStep3(me);
    $('#loading').hidden = true; go(1);
  }).catch(function (e) { $('#loading').textContent = e.message; });

  function go(n) {
    state.step = n;
    document.querySelectorAll('[data-step]').forEach(function (f) { f.hidden = Number(f.dataset.step) !== n; });
    document.querySelectorAll('.steps span').forEach(function (s, i) { s.classList.toggle('on', i < n); });
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('[data-prev]').forEach(function (b) { b.addEventListener('click', function () { go(state.step - 1); }); });

  function err(form, msg) { var e = form.querySelector('.err'); e.textContent = msg || ''; e.hidden = !msg; return !msg; }
  function radioChips(box, values, current, onPick) {
    TS.clear(box);
    values.forEach(function (v) {
      box.appendChild(h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-pressed': String(v === current), 'aria-checked': String(v === current),
        onclick: function (e) {
          box.querySelectorAll('.chip').forEach(function (c) { c.setAttribute('aria-pressed', 'false'); c.setAttribute('aria-checked', 'false'); });
          e.currentTarget.setAttribute('aria-pressed', 'true'); e.currentTarget.setAttribute('aria-checked', 'true');
          onPick(v);
        } }, v));
    });
  }

  // ── 1단계 ──
  function buildStep1(me) {
    var sel = $('#athleteSel');
    sel.appendChild(h('option', { value: '' }, '선수 이름을 선택하세요'));
    state.athletes.forEach(function (a) { sel.appendChild(h('option', { value: a.id }, a.name + ' (' + a.id + ')')); });
    radioChips($('#categoryChips'), CATEGORIES, state.category, setCategory);
    document.querySelectorAll('[data-support]').forEach(function (c) {
      c.addEventListener('click', function () {
        state.supportType = c.dataset.support;
        document.querySelectorAll('[data-support]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === c)); });
      });
    });
    if (loggedAthlete && me) {
      // 로그인한 선수: 본인으로 고정
      setCategory('팀 살로몬');
      radioChips($('#categoryChips'), ['팀 살로몬'], '팀 살로몬', function () {});
      sel.value = me.profile.id; sel.disabled = true;
    }
  }
  function setCategory(c) {
    state.category = c;
    $('#teamBox').hidden = c !== '팀 살로몬';
    $('#otherBox').hidden = !c || c === '팀 살로몬';
  }
  $('#step1').addEventListener('submit', function (e) {
    e.preventDefault(); var f = e.target;
    if (!state.category) return err(f, '신청 구분을 선택하세요.');
    if (state.category === '팀 살로몬') {
      if (!$('#athleteSel').value) return err(f, '선수 이름을 선택하세요.');
    } else {
      if (!$('#org').value.trim()) return err(f, '소속 / 단체명을 입력하세요.');
      if (!$('#applicant').value.trim()) return err(f, '신청자 이름을 입력하세요.');
    }
    err(f, ''); go(2);
  });

  // ── 2단계 ──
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
    renderCart();
  }

  /** 제품 이미지 (없거나 불러오지 못하면 회색 빈칸) */
  function thumb(src, size, alt, ref) {
    var box = h('div', { class: 'thumb ' + (size || 'sm') });
    if (src && ref) box.appendChild(h('span', { class: 'ref', title: '같은 모델의 다른 컬러 사진일 수 있습니다' }, size === 'lg' ? '참고 이미지 · 컬러가 다를 수 있어요' : '참고'));
    if (src && /^https:\/\//.test(src)) {
      var img = h('img', { src: src, alt: alt || '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', function () { img.remove(); box.classList.add('noimg'); });
      box.appendChild(img);
    } else box.classList.add('noimg');
    return box;
  }

  // ── 제품 검색 (한글 → 영문 매칭, 추천 목록) ──
  function key(s) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, '').toUpperCase(); }
  var suggest = [], active = -1;
  function onType() {
    state.picked = null;
    var q = $('#pName').value.trim();
    suggest = q ? TSSearch.search(state.products, q, 30) : [];
    active = suggest.length ? 0 : -1;
    renderList(q);
    // 정확히 같은 이름·품번이면 바로 선택 상태로
    var exact = suggest.filter(function (g) { return key(g.name) === key(q) || key(g.code) === key(q); });
    if (exact.length === 1) applyPick(exact[0], true); else fillOptions();
  }
  function renderList(q) {
    var ul = TS.clear($('#pList')), inp = $('#pName');
    if (!q) { closeList(); return; }
    if (!suggest.length) {
      ul.appendChild(h('li', { class: 'none' }, '"' + q + '"에 맞는 제품이 없습니다. 다른 단어로 찾아보세요. (현재 신청 가능한 제품만 나옵니다)'));
    }
    suggest.forEach(function (g, i) {
      var sub = [g.code, g.colors.join(', '), TS.won(g.price)].join(' · ');
      ul.appendChild(h('li', { role: 'option', id: 'opt' + i, 'aria-selected': String(i === active),
        onmousedown: function (e) { e.preventDefault(); applyPick(g); } },
        thumb(g.img, 'sm', g.name, g.imgRef),
        h('div', { class: 'txt' },
          h('div', { class: 'n' }, g.name),
          h('div', { class: 's' }, sub, g.alias ? h('span', { class: 'ko' }, ' · ' + g.alias) : null))));
    });
    ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
    if (active >= 0) inp.setAttribute('aria-activedescendant', 'opt' + active);
  }
  function closeList() { var ul = $('#pList'); ul.hidden = true; $('#pName').setAttribute('aria-expanded', 'false'); }
  function onKey(e) {
    if ($('#pList').hidden || !suggest.length) return;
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
  function fillOptions() {
    var list = matches(), colors = [];
    // 서버가 예전 코드면 컬러 값이 비어서 옵니다 → 원인을 화면에 바로 표시
    if (list.length && list.every(function (p) { return p.color === undefined || p.color === null || p.color === ''; })) {
      $('#pInfo').textContent = '⚠ 서버(Apps Script)가 예전 버전입니다. 배포 관리에서 "새 버전"으로 다시 배포해 주세요.';
      $('#pInfo').style.color = 'var(--danger)';
      TS.clear($('#pColor')).disabled = true; TS.clear($('#pSize')).disabled = true;
      return;
    }
    $('#pInfo').style.color = '';
    list.forEach(function (p) { if (colors.indexOf(p.color) < 0) colors.push(p.color); });
    var c = TS.clear($('#pColor')); c.disabled = !colors.length;
    colors.forEach(function (x) { c.appendChild(h('option', { value: x }, x)); });
    onColor();
  }
  function onColor() {
    var color = $('#pColor').value, s = TS.clear($('#pSize'));
    var list = matches().filter(function (p) { return p.color === color; });
    s.disabled = !list.length;
    list.forEach(function (p) { s.appendChild(h('option', { value: p.size }, p.size)); });
    var firstOk = Array.prototype.filter.call(s.options, function (o) { return !o.disabled; })[0];
    if (firstOk) s.value = firstOk.value;
    showInfo();
  }
  function selected() {
    var color = $('#pColor').value, size = $('#pSize').value;
    return matches().filter(function (p) { return p.color === color && p.size === size; })[0];
  }
  function showInfo() {
    var p = selected();
    var typed = $('#pName').value.trim();
    var pv = TS.clear($('#pPreview')), any = p || matches()[0];
    pv.hidden = !(any && any.img);
    if (any && any.img) pv.appendChild(thumb(any.img, 'lg', any.name, any.imgRef));
    $('#pInfo').textContent = p ? '품번 ' + p.code + ' · 정상가 ' + TS.won(p.price)
      : typed && !matches().length ? '아래 추천 목록에서 제품을 골라 주세요.'
      : '한글로 검색해도 됩니다. 추천 목록에서 고르면 컬러·사이즈를 선택할 수 있습니다.';
  }
  function addItem() {
    var f = $('#step2'), p = selected(), qty = Math.floor(Number($('#pQty').value));
    if (!p) return err(f, '제품명, 컬러, 사이즈를 선택하세요.');
    if (!(qty >= 1 && qty <= 99)) return err(f, '수량은 1~99 사이로 입력하세요.');
    var already = state.items.filter(function (i) { return i.p === p; })[0];
    var total = qty + (already ? already.qty : 0);
    if (total > 99) return err(f, '한 제품은 99개까지 신청할 수 있습니다.');
    if (already) already.qty = total; else state.items.push({ p: p, qty: qty });
    err(f, ''); $('#pName').value = ''; state.picked = null; $('#pQty').value = 1; fillOptions(); renderCart();
  }
  function renderCart() {
    var box = TS.clear($('#cart'));
    if (!state.items.length) { box.appendChild(h('div', { class: 'empty' }, '추가한 제품이 없습니다.')); return; }
    var sum = 0;
    state.items.forEach(function (it, idx) {
      sum += it.p.price * it.qty;
      box.appendChild(h('div', { class: 'card' },
        h('div', { class: 'row' },
          h('div', { class: 'cart-item' }, thumb(it.p.img, 'md', it.p.name, it.p.imgRef),
            h('div', null, h('div', { class: 'title' }, it.p.name), h('div', { class: 'muted' }, it.p.code + ' · ' + it.p.color + ' / ' + it.p.size + ' · ' + it.qty + '개'))),
          h('div', null, h('b', { style: 'white-space:nowrap' }, TS.won(it.p.price * it.qty)))),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn small danger', onclick: function () { state.items.splice(idx, 1); renderCart(); } }, '삭제'))));
    });
    box.appendChild(h('div', { class: 'row', style: 'padding:10px 4px' }, h('b', null, '정상가 합계'), h('b', null, TS.won(sum))));
  }
  $('#step2').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!state.items.length) return err(e.target, '제품을 1개 이상 추가하세요.');
    err(e.target, ''); go(3);
  });

  // ── 3단계 ──
  function buildStep3(me) {
    radioChips($('#methodChips'), METHODS, state.method, function (m) { state.method = m; $('#addrBox').hidden = ADDRESS_METHODS.indexOf(m) < 0; });
    if (me) { $('#recipient').value = me.profile.name || ''; $('#phone').value = me.profile.phone || ''; }
  }
  $('#step3').addEventListener('submit', function (e) {
    e.preventDefault(); var f = e.target;
    if (!$('#recipient').value.trim()) return err(f, '수령인을 입력하세요.');
    if (!/^[0-9\-+ ]{9,20}$/.test($('#phone').value.trim())) return err(f, '연락처를 정확히 입력하세요. (예: 010-1234-5678)');
    if (ADDRESS_METHODS.indexOf(state.method) >= 0 && (!$('#address').value.trim() || !$('#zip').value.trim())) return err(f, '주소와 우편번호를 입력하세요.');
    err(f, ''); renderReview(); go(4);
  });

  // ── 4단계 ──
  function applicantInfo() {
    if (state.category === '팀 살로몬') {
      var a = state.athletes.filter(function (x) { return x.id === $('#athleteSel').value; })[0];
      return { org: '팀 살로몬', name: a ? a.name : '' };
    }
    return { org: $('#org').value.trim(), name: $('#applicant').value.trim() };
  }
  function renderReview() {
    var a = applicantInfo(), box = TS.clear($('#review'));
    var sum = state.items.reduce(function (s, i) { return s + i.p.price * i.qty; }, 0);
    function line(k, v) { return h('div', { class: 'review-line' }, h('span', null, k), h('b', null, v)); }
    box.appendChild(h('div', { class: 'card' },
      line('신청 구분', state.category + (state.category === '팀 살로몬' ? ' · ' + state.supportType : '')),
      line('소속', a.org), line('신청자', a.name),
      line('제품', state.items.length + '종 · ' + state.items.reduce(function (s, i) { return s + i.qty; }, 0) + '개'),
      line('정상가 합계', TS.won(sum)),
      line('수령인', $('#recipient').value.trim() + ' · ' + $('#phone').value.trim()),
      line('배송', state.method + (ADDRESS_METHODS.indexOf(state.method) >= 0 ? ' · (' + $('#zip').value.trim() + ') ' + $('#address').value.trim() : ''))
    ));
  }
  $('#step4').addEventListener('submit', function (e) {
    e.preventDefault(); var f = e.target, btn = $('#submitBtn');
    var a = applicantInfo();
    btn.disabled = true; btn.textContent = '제출 중…';
    var payload = {
      category: state.category, athleteId: $('#athleteSel').value, supportType: state.supportType, org: a.org, applicant: a.name,
      items: state.items.map(function (i) { return { code: i.p.code, color: i.p.color, size: i.p.size, qty: i.qty }; }),
      shipping: { recipient: $('#recipient').value.trim(), phone: $('#phone').value.trim(), method: state.method,
                  address: ADDRESS_METHODS.indexOf(state.method) >= 0 ? $('#address').value.trim() : '', zip: ADDRESS_METHODS.indexOf(state.method) >= 0 ? $('#zip').value.trim() : '' },
      memo: $('#memo').value.trim()
    };
    TS.api('submitOrder', payload).then(function (r) {
      $('#orderNo').textContent = r.orderNo;
      $('#copyData').value = state.items.map(function (i) {
        return [r.orderNo, r.receivedAt, state.category, a.org, a.name, i.p.name, i.p.code, i.p.color, i.p.size, i.qty, i.p.price, i.p.price * i.qty,
                payload.shipping.recipient, payload.shipping.phone, payload.shipping.address, payload.shipping.zip, payload.shipping.method].join('\t');
      }).join('\n');
      document.querySelectorAll('[data-step]').forEach(function (x) { x.hidden = true; });
      $('#done').hidden = false; window.scrollTo(0, 0);
    }).catch(function (x) { err(f, x.message); }).then(function () { btn.disabled = false; btn.textContent = '신청서 제출'; });
  });

  $('#copyBtn').addEventListener('click', function () {
    var t = $('#copyData');
    (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(function () { TS.toast('복사했습니다 ✓'); })
      .catch(function () { t.select(); document.execCommand('copy'); TS.toast('복사했습니다 ✓'); });
  });
  $('#newBtn').addEventListener('click', function () { location.reload(); });
})();
