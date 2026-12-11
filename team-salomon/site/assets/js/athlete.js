/* 선수 개인 페이지 — 서버가 본인 데이터만 내려줍니다 */
(function () {
  'use strict';
  var $ = TS.$, h = TS.h, data = null, races = [];
  var s = TS.Session.get();
  if (!s || s.role !== 'athlete') { location.replace('login.html'); return; }

  $('#logoutBtn').addEventListener('click', function () { TS.logout('index.html'); });
  TS.tabs(document.querySelector('.tabs'));
  TS.loadRaces().then(function (d) { races = d.races; }).catch(function () {});

  function load() {
    return TS.api('me').then(function (d) {
      data = d;
      $('#hello').textContent = d.profile.name + ' 선수';
      $('#subline').textContent = d.profile.id + (d.profile.discipline ? ' · ' + d.profile.discipline : '');
      renderOrders(); renderLimits(); renderResults(); renderEntries();
    }).catch(handleErr);
  }
  function handleErr(e) {
    TS.toast(e.message, true);
    if (e.auth) setTimeout(function () { location.replace('login.html'); }, 1200);
  }

  // ── 주문 내역 ──
  var STATUS_BADGE = { '요청': '', '출고': 'accent', '수령': 'ok', '취소': 'danger' };
  function renderOrders() {
    var box = TS.clear($('#ordersBox')); box.className = 'list';
    var orders = data.orders.slice().sort(function (a, b) { return a.receivedAt < b.receivedAt ? 1 : -1; });
    if (!orders.length) { box.appendChild(h('div', { class: 'empty' }, '주문 내역이 없습니다. 상단의 [제품 신청]에서 신청할 수 있습니다.')); return; }
    orders.forEach(function (o) {
      box.appendChild(h('article', { class: 'card' },
        h('div', { class: 'row' },
          h('div', null, h('div', { class: 'title' }, o.name), h('div', { class: 'muted' }, o.date + ' · ' + o.code)),
          h('span', { class: 'badge ' + (STATUS_BADGE[o.status] || '') }, o.status)),
        h('div', { class: 'meta' },
          h('span', null, '컬러 ', h('b', null, o.color)), h('span', null, '사이즈 ', h('b', null, o.size)),
          h('span', null, '수량 ', h('b', null, o.qty)), h('span', null, '정상가 ', h('b', null, TS.won(o.price))),
          h('span', { class: 'badge ' + (o.supportType === '지원' ? 'dark' : '') }, o.supportType || '—'))
      ));
    });
  }

  // ── 잔여 한도 ──
  function renderLimits() {
    var box = TS.clear($('#limitsBox')); box.className = 'list cols2';
    if (!data.contracts.length) { box.appendChild(h('div', { class: 'empty' }, '등록된 계약이 없습니다.')); return; }
    data.contracts.forEach(function (c) {
      var level = c.rate > 1 ? 'danger' : c.rate >= 0.8 ? 'warn' : '';
      box.appendChild(h('article', { class: 'card' },
        h('div', { class: 'row' }, h('div', { class: 'title' }, c.name), h('span', { class: 'badge ' + level }, '사용률 ' + TS.pct(c.rate))),
        h('div', { class: 'muted' }, '계약 기간 ' + c.start + ' ~ ' + c.end),
        h('div', { class: 'meter ' + level, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(c.rate * 100), 'aria-label': c.name + ' 사용률' },
          h('span', { style: 'width:' + Math.min(100, Math.round(c.rate * 100)) + '%' })),
        h('div', { class: 'amounts' },
          h('div', null, h('span', null, '지원 한도'), h('b', null, TS.won(c.limit))),
          h('div', null, h('span', null, '사용액'), h('b', null, TS.won(c.used))),
          h('div', null, h('span', null, '잔여 한도'), h('b', { style: c.remaining < 0 ? 'color:var(--danger)' : '' }, TS.won(c.remaining))))
      ));
    });
    box.appendChild(h('p', { class: 'muted', style: 'grid-column:1/-1' }, '사용액 = 계약 기간 안에 신청한 "지원" 주문의 정상가 × 수량 합계 (취소 제외)'));
  }

  // ── 대회 기록 ──
  function renderResults() {
    var box = TS.clear($('#resultsBox')); box.className = 'list cols2';
    var list = data.results.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    if (!list.length) { box.appendChild(h('div', { class: 'empty' }, '아직 입력한 기록이 없습니다.')); return; }
    list.forEach(function (r) {
      box.appendChild(h('article', { class: 'card' },
        h('div', { class: 'row' },
          h('div', null, h('div', { class: 'title' }, r.name), h('div', { class: 'muted' }, r.date + ' · ' + r.distance)),
          h('div', { class: 'title', style: 'font-variant-numeric:tabular-nums' }, r.time)),
        h('div', { class: 'meta' },
          h('span', null, '전체 ', h('b', null, r.rankOverall ? r.rankOverall + '위' : '—')),
          h('span', null, '부문 ', h('b', null, r.rankCategory ? r.rankCategory + '위' : '—')),
          r.note ? h('span', null, r.note) : null),
        h('div', { class: 'form-actions' },
          h('button', { class: 'btn small ghost', type: 'button', onclick: function () { editResult(r); } }, '수정'),
          h('button', { class: 'btn small danger', type: 'button', onclick: function () { remove('deleteResult', r.id, r.name); } }, '삭제'))
      ));
    });
  }

  function editResult(r) {
    r = r || {};
    TS.modalForm({
      title: r.id ? '대회 기록 수정' : '대회 기록 추가',
      fields: [
        { name: 'name', label: '대회명', required: true, value: r.name },
        { name: 'date', label: '일자', type: 'date', required: true, value: r.date },
        { name: 'distance', label: '종목·거리', required: true, value: r.distance, hint: '예: 트레일 50K, 풀코스' },
        { name: 'time', label: '기록 (hh:mm:ss)', required: true, value: r.time, attrs: { inputmode: 'numeric', placeholder: '03:12:45' },
          validate: function (v) { return /^\d{1,3}:[0-5]\d:[0-5]\d$/.test(v) ? '' : 'hh:mm:ss 형식으로 입력하세요. (예: 03:12:45)'; } },
        { name: 'rankOverall', label: '전체 순위', type: 'number', value: r.rankOverall, attrs: { min: 1, inputmode: 'numeric' } },
        { name: 'rankCategory', label: '부문 순위', type: 'number', value: r.rankCategory, attrs: { min: 1, inputmode: 'numeric' } },
        { name: 'note', label: '비고', type: 'textarea', value: r.note }
      ],
      onSubmit: function (v) { v.id = r.id; return TS.api('saveResult', v); }
    }).then(function (res) { if (res) { TS.toast('저장했습니다 ✓'); load(); } });
  }

  // ── 참가 예정 대회 ──
  function renderEntries() {
    var box = TS.clear($('#entriesBox')); box.className = 'list cols2';
    var list = data.entries.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (!list.length) { box.appendChild(h('div', { class: 'empty' }, '참가 예정 대회가 없습니다.')); return; }
    list.forEach(function (e) {
      box.appendChild(h('article', { class: 'card' },
        h('div', { class: 'row' },
          h('div', null, h('div', { class: 'title' }, e.name), h('div', { class: 'muted' }, [e.date, e.place, e.distance].filter(Boolean).join(' · '))),
          h('span', { class: 'badge ' + (e.confirmed ? 'ok' : 'warn') }, e.confirmed ? '참가 확정' : '미확정')),
        e.memo ? h('div', { class: 'notice' }, '지원 요청: ' + e.memo) : null,
        h('div', { class: 'form-actions' },
          h('button', { class: 'btn small ghost', type: 'button', onclick: function () { editEntry(e); } }, '수정'),
          h('button', { class: 'btn small danger', type: 'button', onclick: function () { remove('deleteEntry', e.id, e.name); } }, '삭제'))
      ));
    });
  }

  function editEntry(e) {
    e = e || {};
    TS.modalForm({
      title: e.id ? '참가 예정 대회 수정' : '참가 예정 대회 추가',
      fields: [
        { name: 'name', label: '대회명', required: true, value: e.name },
        { name: 'date', label: '일자', type: 'date', required: true, value: e.date },
        { name: 'place', label: '장소', value: e.place, hint: '예: 대한민국 · 제주' },
        { name: 'distance', label: '종목·거리', required: true, value: e.distance },
        { name: 'confirmed', label: '참가 확정', type: 'checkbox', value: e.confirmed },
        { name: 'memo', label: '필요한 지원 요청 메모', type: 'textarea', value: e.memo, hint: '예: 참가비 지원, 장비, 숙박 등' }
      ],
      onSubmit: function (v) { v.id = e.id; v.raceId = e.raceId || ''; return TS.api('saveEntry', v); }
    }).then(function (res) { if (res) { TS.toast('저장했습니다 ✓'); load(); } });
  }

  function pickRace() {
    if (!races.length) { TS.toast('불러온 대회 일정이 없습니다. 직접 입력해 주세요.', true); return; }
    TS.modalForm({
      title: '대회 목록에서 선택',
      submitLabel: '다음',
      fields: [{ name: 'raceId', label: '대회', type: 'select', required: true,
        options: [{ value: '', label: '대회를 선택하세요' }].concat(races.map(function (r) {
          return { value: r.id, label: r.date + ' · ' + r.name + ' (' + [r.country, r.city].filter(Boolean).join(' ') + ')' };
        })) }],
      onSubmit: function (v) { return v; }
    }).then(function (v) {
      if (!v) return;
      var r = races.filter(function (x) { return x.id === v.raceId; })[0];
      editEntry({ raceId: r.id, name: r.name, date: r.date, place: [r.country, r.city].filter(Boolean).join(' · '), distance: (r.distances || [])[0] || '' });
    });
  }

  function remove(action, id, name) {
    if (!confirm('"' + name + '" 항목을 삭제할까요?')) return;
    TS.api(action, { id: id }).then(function () { TS.toast('삭제했습니다'); load(); }).catch(handleErr);
  }

  $('#addResult').addEventListener('click', function () { editResult(); });
  $('#addEntry').addEventListener('click', function () { editEntry(); });
  $('#addEntryFromList').addEventListener('click', pickRace);
  load();
})();
