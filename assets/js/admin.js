/* 관리자 페이지 — 주제별 통합 보기 + 선수/계약 관리 */
(function () {
  'use strict';
  var $ = TS.$, h = TS.h, D = null, athleteName = {};
  var s = TS.Session.get();
  if (!s || s.role !== 'admin') { location.replace('login.html?next=admin.html#admin'); return; }
  if (window.APP_CONFIG && /^https:\/\/docs\.google\.com\//.test(window.APP_CONFIG.SHIPPING_SHEET_URL || '')) {
    $('#shipSheet').href = window.APP_CONFIG.SHIPPING_SHEET_URL; $('#shipSheet').hidden = false;
  }

  $('#logoutBtn').addEventListener('click', function () { TS.logout('index.html'); });
  $('#reloadBtn').addEventListener('click', function () { load(true).then(function (ok) { if (ok) TS.toast('최신 데이터로 갱신했습니다'); }); });
  TS.tabs(document.querySelector('.tabs'));

  TS.skeleton($('#oTable'), 3);

  /** 캐시로 먼저 그리고, 서버의 최신 데이터가 오면 다시 그림 */
  function load(force) {
    if (force) TS.Cache.drop('adminData');
    return TS.cached('adminData', { maxAge: 6 * 3600 * 1000, onData: apply }).then(function () { return true; }).catch(function (e) {
      if (!TS.handleAuth(e)) TS.toast(e.message, true);
      return false;
    });
  }
  function apply(d) {
      D = d; athleteName = {};
      d.athletes.forEach(function (a) { athleteName[a.id] = a.name; });
      fillAthleteSelect($('#oAthlete')); fillAthleteSelect($('#rAthlete'));
      var st = $('#oStatus'), cur = st.value; TS.clear(st).appendChild(h('option', { value: '' }, '전체'));
      d.statuses.forEach(function (x) { st.appendChild(h('option', { value: x, selected: x === cur }, x)); });
      renderAll();
  }
  function fillAthleteSelect(sel) {
    var cur = sel.value; TS.clear(sel).appendChild(h('option', { value: '' }, '전체 선수'));
    D.athletes.forEach(function (a) { sel.appendChild(h('option', { value: a.id, selected: a.id === cur }, a.name + ' (' + a.id + ')')); });
  }
  /** 한 구역에서 오류가 나도 나머지 구역은 그대로 보이게, 오류난 구역에는 원인을 적습니다. */
  function renderAll() {
    [[renderStats, '#stats'], [renderOrders, '#oTable'], [renderLimits, '#lTable'], [renderResults, '#rTable'], [renderEntries, '#eList'],
     [renderAthletes, '#aTable'], [renderContracts, '#cTable']].forEach(function (x) {
      try { x[0](); } catch (e) {
        console.error(e);
        var box = x[1] && $(x[1]);
        if (box) TS.clear(box).appendChild(h('div', { class: 'empty' }, '이 부분을 그리다 오류가 났습니다: ' + e.message + ' — 이 화면을 캡처해 보내 주세요.'));
      }
    });
  }
  function nameOf(id) { return athleteName[id] || id || '—'; }

  /** 간단한 표: cols = [{label, get, num, cls}] */
  function table(cols, rows, opts) {
    opts = opts || {};
    if (!rows.length) return h('div', { class: 'empty' }, opts.empty || '해당하는 데이터가 없습니다.');
    var thead = h('thead', null, h('tr', null, cols.map(function (c) { return h('th', { class: c.num ? 'num' : '' }, c.label); })));
    var tbody = h('tbody', null, rows.map(function (r) {
      return h('tr', { class: opts.rowClass ? opts.rowClass(r) : '' }, cols.map(function (c) {
        var v = c.get(r);
        return h('td', { class: (c.num ? 'num ' : '') + (c.cls || '') }, v instanceof Node ? v : (v === undefined || v === null || v === '' ? '—' : String(v)));
      }));
    }));
    var foot = opts.foot ? h('tfoot', null, h('tr', null, opts.foot.map(function (f, i) { return h('td', { class: cols[i] && cols[i].num ? 'num' : '' }, f); }))) : null;
    return h('div', { class: 'table-wrap' }, h('table', null, thead, tbody, foot));
  }
  function rateBadge(rate) { var lv = rate > 1 ? 'danger' : rate >= 0.8 ? 'warn' : ''; return h('span', { class: 'badge ' + lv }, TS.pct(rate)); }
  function levelOf(rate) { return rate > 1 ? 'danger' : rate >= 0.8 ? 'warn' : ''; }

  // ── 요약 카드 ──
  function renderStats() {
    var month = TS.todayKST().slice(0, 7), today = TS.todayKST();
    var orderNos = {}; D.orders.forEach(function (o) { if (String(o.date || '').slice(0, 7) === month && o.status !== '취소') orderNos[o.orderNo] = true; });
    var over = {}; D.contracts.forEach(function (c) { if (c.rate > 1) over[c.athleteId] = true; });
    var races = {}; D.entries.forEach(function (e) { if (String(e.date || '').slice(0, 7) === month && e.date >= today) races[e.name + '|' + e.date] = true; });
    var stats = [
      ['전체 선수', D.athletes.filter(function (a) { return a.status !== '비활성'; }).length + '명'],
      ['이번 달 주문', Object.keys(orderNos).length + '건'],
      ['한도 초과 선수', Object.keys(over).length + '명', Object.keys(over).length > 0],
      ['이번 달 참가 예정 대회', Object.keys(races).length + '개']
    ];
    var box = TS.clear($('#stats'));
    stats.forEach(function (x) { box.appendChild(h('div', { class: 'stat' + (x[2] ? ' alert' : '') }, h('div', { class: 'n' }, x[1]), h('div', { class: 'l' }, x[0]))); });
  }

  // ── 주문 현황 ──
  ['#oAthlete', '#oFrom', '#oTo', '#oStatus'].forEach(function (id) { $(id).addEventListener('change', renderOrders); });
  function filteredOrders() {
    var a = $('#oAthlete').value, f = $('#oFrom').value, t = $('#oTo').value, st = $('#oStatus').value;
    return D.orders.filter(function (o) {
      return (!a || o.athleteId === a) && (!f || o.date >= f) && (!t || o.date <= t) && (!st || o.status === st);
    }).sort(function (x, y) { return String(x.receivedAt) < String(y.receivedAt) ? 1 : -1; });
  }
  function renderOrders() {
    var rows = filteredOrders();
    $('#oCount').textContent = rows.length + '건';
    // 품번별 합계
    var by = {};
    rows.forEach(function (o) {
      if (o.status === '취소') return;
      var k = o.code; by[k] = by[k] || { code: o.code, name: o.name, qty: 0, amount: 0 };
      by[k].qty += Number(o.qty) || 0; by[k].amount += (Number(o.qty) || 0) * (Number(o.price) || 0);
    });
    var sum = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.amount - a.amount; });
    var tq = 0, ta = 0; sum.forEach(function (x) { tq += x.qty; ta += x.amount; });
    TS.clear($('#oSummary')).appendChild(table([
      { label: '품번', get: function (r) { return r.code; } }, { label: '제품명', get: function (r) { return r.name; } },
      { label: '수량', num: true, get: function (r) { return TS.comma(r.qty); } }, { label: '정상가 합계', num: true, get: function (r) { return TS.won(r.amount); } }
    ], sum, { foot: ['합계 (취소 제외)', '', TS.comma(tq), TS.won(ta)] }));
    TS.clear($('#oTable')).appendChild(table([
      { label: '주문일', get: function (r) { return r.date; } }, { label: '접수번호', get: function (r) { return r.orderNo; } },
      { label: '신청자', get: function (r) { return (r.applicant || nameOf(r.athleteId)) + (r.athleteId ? ' (' + r.athleteId + ')' : ''); } },
      { label: '품번', get: function (r) { return r.code; } }, { label: '제품명', get: function (r) { return r.name; } },
      { label: '컬러', get: function (r) { return r.color; } }, { label: '사이즈', get: function (r) { return r.size; } },
      { label: '수량', num: true, get: function (r) { return r.qty; } }, { label: '정상가', num: true, get: function (r) { return TS.won(r.price); } },
      { label: '지원/구매', get: function (r) { return r.supportType; } },
      { label: '상태', get: statusSelect }, { label: '배송', get: function (r) { return r.method; } },
      { label: '요청 메모', cls: 'wrap', get: function (r) { return r.memo; } }
    ], rows));
  }
  /** 상태는 보기만 합니다. 수령은 선수가 [받았어요]로 확정하고, 취소는 선수가 [신청 취소]로 합니다. */
  var STATUS_BADGE = { '요청': '', '출고': '', '수령': 'ok', '취소': 'danger' };
  function statusSelect(o) {
    var label = o.status === '출고' ? '요청' : o.status;
    return h('span', { class: 'badge ' + (STATUS_BADGE[label] || '') }, label === '요청' ? '수령 대기' : label);
  }
  $('#oCsv').addEventListener('click', function () {
    TS.downloadCSV('주문현황_' + TS.todayKST() + '.csv',
      ['주문일', '접수번호', '선수ID', '신청자', '품번', '제품명', '컬러', '사이즈', '수량', '정상가', '소계', '지원/구매', '상태', '수령인', '연락처', '주소', '우편번호', '배송방법', '요청메모'],
      filteredOrders().map(function (o) { return [o.date, o.orderNo, o.athleteId, o.applicant, o.code, o.name, o.color, o.size, o.qty, o.price, o.qty * o.price, o.supportType, o.status, o.recipient, o.phone, o.address, o.zip, o.method, o.memo]; }));
  });

  // ── 한도 현황 ──
  $('#lFilter').addEventListener('change', renderLimits);
  function filteredContracts() {
    var f = $('#lFilter').value, today = TS.todayKST();
    return D.contracts.filter(function (c) {
      return !f || (f === 'active' && c.start <= today && c.end >= today) || (f === 'warn' && c.rate >= 0.8);
    }).sort(function (a, b) { return b.rate - a.rate; });
  }
  function renderLimits() {
    TS.clear($('#lTable')).appendChild(table([
      { label: '선수', get: function (r) { return nameOf(r.athleteId); } }, { label: '계약명', get: function (r) { return r.name; } },
      { label: '계약 기간', get: function (r) { return r.start + ' ~ ' + r.end; } },
      { label: '지원 한도', num: true, get: function (r) { return TS.won(r.limit); } }, { label: '사용액', num: true, get: function (r) { return TS.won(r.used); } },
      { label: '잔여', num: true, get: function (r) { return TS.won(r.remaining); } }, { label: '사용률', num: true, get: function (r) { return rateBadge(r.rate); } }
    ], filteredContracts(), { rowClass: function (r) { return levelOf(r.rate); } }));
  }
  $('#lCsv').addEventListener('click', function () {
    TS.downloadCSV('한도현황_' + TS.todayKST() + '.csv', ['선수ID', '선수', '계약ID', '계약명', '시작일', '종료일', '지원한도', '사용액', '잔여', '사용률(%)'],
      filteredContracts().map(function (c) { return [c.athleteId, nameOf(c.athleteId), c.id, c.name, c.start, c.end, c.limit, c.used, c.remaining, Math.round(c.rate * 100)]; }));
  });

  // ── 대회 기록 ──
  ['#rGroup', '#rAthlete'].forEach(function (id) { $(id).addEventListener('change', renderResults); });
  function filteredResults() {
    var a = $('#rAthlete').value, g = $('#rGroup').value;
    return D.results.filter(function (r) { return !a || r.athleteId === a; }).sort(function (x, y) {
      var kx = g === 'race' ? x.date + x.name : nameOf(x.athleteId) + x.date, ky = g === 'race' ? y.date + y.name : nameOf(y.athleteId) + y.date;
      if (kx !== ky) return g === 'race' ? (kx < ky ? 1 : -1) : (kx < ky ? -1 : 1);
      return x.time < y.time ? -1 : 1;
    });
  }
  function renderResults() {
    var rows = filteredResults(), g = $('#rGroup').value, prev = null;
    var cols = g === 'race'
      ? [{ label: '대회명', get: function (r) { return r.name + ' (' + r.date + ')'; } }, { label: '선수', get: function (r) { return nameOf(r.athleteId); } }]
      : [{ label: '선수', get: function (r) { return nameOf(r.athleteId); } }, { label: '대회명', get: function (r) { return r.name; } }, { label: '일자', get: function (r) { return r.date; } }];
    cols = cols.concat([
      { label: '종목·거리', get: function (r) { return r.distance; } }, { label: '기록', num: true, get: function (r) { return r.time; } },
      { label: '전체', num: true, get: function (r) { return r.rankOverall ? r.rankOverall + '위' : ''; } },
      { label: '부문', num: true, get: function (r) { return r.rankCategory ? r.rankCategory + '위' : ''; } },
      { label: '비고', cls: 'wrap', get: function (r) { return r.note; } }
    ]);
    // 같은 그룹의 첫 칸은 처음에만 표시
    var first = cols[0].get; cols[0] = { label: cols[0].label, get: function (r) { var k = first(r); var v = k === prev ? '' : k; prev = k; return v ? h('b', null, v) : ''; } };
    TS.clear($('#rTable')).appendChild(table(cols, rows));
  }
  $('#rCsv').addEventListener('click', function () {
    TS.downloadCSV('대회기록_' + TS.todayKST() + '.csv', ['대회명', '일자', '선수ID', '선수', '종목·거리', '기록', '전체순위', '부문순위', '비고'],
      filteredResults().map(function (r) { return [r.name, r.date, r.athleteId, nameOf(r.athleteId), r.distance, r.time, r.rankOverall, r.rankCategory, r.note]; }));
  });

  // ── 참가 예정 ──
  $('#eScope').addEventListener('change', renderEntries);
  function groupedEntries() {
    var scope = $('#eScope').value, today = TS.todayKST(), month = today.slice(0, 7), groups = {};
    D.entries.filter(function (e) { return !scope || (scope === 'upcoming' && e.date >= today) || (scope === 'month' && e.date.slice(0, 7) === month); })
      .forEach(function (e) {
        var k = e.date + '|' + e.name.replace(/\s+/g, '');
        groups[k] = groups[k] || { name: e.name, date: e.date, place: e.place, list: [] };
        groups[k].list.push(e);
      });
    return Object.keys(groups).sort().map(function (k) { return groups[k]; });
  }
  function renderEntries() {
    var box = TS.clear($('#eList')), groups = groupedEntries();
    if (!groups.length) { box.appendChild(h('div', { class: 'empty' }, '참가 예정 대회가 없습니다.')); return; }
    groups.forEach(function (g) {
      var conf = g.list.filter(function (e) { return e.confirmed; }).length;
      box.appendChild(h('article', { class: 'card' },
        h('div', { class: 'row' },
          h('div', null, h('div', { class: 'title' }, g.name), h('div', { class: 'muted' }, [g.date, g.place].filter(Boolean).join(' · '))),
          h('span', { class: 'badge dark' }, g.list.length + '명 · 확정 ' + conf)),
        table([
          { label: '선수', get: function (e) { return nameOf(e.athleteId); } }, { label: '종목·거리', get: function (e) { return e.distance; } },
          { label: '참가', get: function (e) { return h('span', { class: 'badge ' + (e.confirmed ? 'ok' : 'warn') }, e.confirmed ? '확정' : '미확정'); } },
          { label: '지원 요청 메모', cls: 'wrap', get: function (e) { return e.memo; } }
        ], g.list)));
    });
  }
  $('#eCsv').addEventListener('click', function () {
    var rows = [];
    groupedEntries().forEach(function (g) { g.list.forEach(function (e) { rows.push([g.name, g.date, e.place, e.athleteId, nameOf(e.athleteId), e.distance, e.confirmed ? 'Y' : 'N', e.memo]); }); });
    TS.downloadCSV('참가예정_' + TS.todayKST() + '.csv', ['대회명', '일자', '장소', '선수ID', '선수', '종목·거리', '참가확정', '지원요청메모'], rows);
  });

  // ── 선수 관리 ──
  function renderAthletes() {
    TS.clear($('#aTable')).appendChild(table([
      { label: '선수ID', get: function (a) { return a.id; } }, { label: '이름', get: function (a) { return a.name; } },
      { label: '연락처', get: function (a) { return a.phone; } }, { label: '주종목', get: function (a) { return a.discipline; } },
      { label: '상태', get: function (a) { return h('span', { class: 'badge ' + (a.status === '비활성' ? '' : 'ok') }, a.status); } },
      { label: '비밀번호', get: function (a) {
          if (a.locked) return h('span', { class: 'badge danger' }, '잠김');
          return a.passwordSet ? h('span', { class: 'badge ok', title: '설정일 ' + a.passwordSetAt }, '설정됨') : h('span', { class: 'badge warn' }, '첫 로그인 전');
        } },
      { label: '', get: function (a) {
          return h('span', { style: 'display:flex;gap:6px' },
            h('button', { class: 'btn small ghost', type: 'button', onclick: function () { editAthlete(a); } }, '수정'),
            h('button', { class: 'btn small danger', type: 'button', onclick: function () { resetPw(a); } }, '비밀번호 초기화'));
        } }
    ], D.athletes, { empty: '등록된 선수가 없습니다.' }));
  }
  function editAthlete(a) {
    if (!D) { TS.toast('데이터를 아직 불러오는 중입니다. 잠시 후 다시 눌러 주세요.', true); load(true); return; }
    a = a || {};
    TS.modalForm({
      title: a.id ? '선수 정보 수정' : '선수 등록',
      fields: [
        { name: 'name', label: '이름', required: true, value: a.name },
        { name: 'phone', label: '연락처', type: 'tel', value: a.phone, validate: function (v) { return /^[0-9\-+ ]{9,20}$/.test(v) ? '' : '연락처 형식을 확인하세요.'; } },
        { name: 'discipline', label: '주종목', type: 'select', value: a.discipline, options: ['', '트레일러닝', '로드러닝', '트레일·로드'] },
        { name: 'status', label: '상태', type: 'select', value: a.status || '활성', options: ['활성', '비활성'] },
        { name: 'memo', label: '메모', type: 'textarea', value: a.memo }
      ],
      onSubmit: function (v) { v.id = a.id; return TS.api('saveAthlete', v); }
    }).then(function (r) {
      if (!r) return;
      TS.toast(a.id ? '저장했습니다 ✓' : '등록했습니다 ✓ 선수가 이름으로 첫 로그인하면 비밀번호를 정합니다');
      load(true);
    });
  }
  function resetPw(a) {
    if (!confirm(a.name + ' 선수의 비밀번호를 초기화할까요?\n기존 비밀번호로는 더 이상 로그인할 수 없습니다.')) return;
    TS.api('resetPassword', { athleteId: a.id }).then(function () {
      TS.toast(a.name + ' 선수 비밀번호를 초기화했습니다. 다음 로그인 때 새로 정합니다.');
      load(true);
    }).catch(function (e) { TS.toast(e.message, true); });
  }
  $('#addAthlete').addEventListener('click', function () { editAthlete(); });
  $('#aCsv').addEventListener('click', function () {
    TS.downloadCSV('선수목록_' + TS.todayKST() + '.csv', ['선수ID', '이름', '연락처', '주종목', '상태', '등록일', '비밀번호설정', '메모'],
      D.athletes.map(function (a) { return [a.id, a.name, a.phone, a.discipline, a.status, a.createdAt, a.passwordSet ? 'Y' : 'N', a.memo]; }));
  });

  // ── 계약 ──
  function renderContracts() {
    var rows = D.contracts.slice().sort(function (a, b) { return (nameOf(a.athleteId) + a.start).localeCompare(nameOf(b.athleteId) + b.start, 'ko'); });
    TS.clear($('#cTable')).appendChild(table([
      { label: '선수', get: function (c) { return nameOf(c.athleteId); } }, { label: '계약명', get: function (c) { return c.name; } },
      { label: '계약 기간', get: function (c) { return c.start + ' ~ ' + c.end; } }, { label: '지원 한도', num: true, get: function (c) { return TS.won(c.limit); } },
      { label: '', get: function (c) {
          return h('span', { style: 'display:flex;gap:6px' },
            h('button', { class: 'btn small ghost', type: 'button', onclick: function () { editContract(c); } }, '수정'),
            h('button', { class: 'btn small danger', type: 'button', onclick: function () { deleteContract(c); } }, '삭제'));
        } }
    ], rows, { empty: '등록된 계약이 없습니다.' }));
  }
  function editContract(c) {
    if (!D || !D.athletes) { TS.toast('데이터를 아직 불러오는 중입니다. 잠시 후 다시 눌러 주세요.', true); load(true); return; }
    if (!D.athletes.length) { TS.toast('먼저 [선수 등록]으로 선수를 등록하세요.', true); return; }
    c = c || {};
    TS.modalForm({
      title: c.id ? '계약 수정' : '계약 추가',
      fields: [
        { name: 'athleteId', label: '선수', type: 'select', required: true, value: c.athleteId,
          options: [{ value: '', label: '선수를 선택하세요' }].concat(D.athletes.map(function (a) { return { value: a.id, label: a.name + ' (' + a.id + ')' }; })) },
        { name: 'name', label: '계약명', required: true, value: c.name, hint: '예: 2027 앰배서더' },
        { name: 'start', label: '시작일', type: 'date', required: true, value: c.start },
        { name: 'end', label: '종료일', type: 'date', required: true, value: c.end, validate: function (v, all) { return all.start && v < all.start ? '종료일이 시작일보다 빠릅니다.' : ''; } },
        { name: 'limit', label: '지원 한도 (원)', type: 'number', required: true, value: c.limit, attrs: { min: 0, step: 10000, inputmode: 'numeric' },
          validate: function (v) { return Number(v) >= 0 ? '' : '0 이상의 숫자로 입력하세요.'; } },
        { name: 'memo', label: '메모', type: 'textarea', value: c.memo }
      ],
      onSubmit: function (v) { v.id = c.id; return TS.api('saveContract', v); }
    }).then(function (r) { if (r) { TS.toast('저장했습니다 ✓'); load(true); } });
  }
  function deleteContract(c) {
    if (!confirm(nameOf(c.athleteId) + ' · ' + c.name + ' 계약을 삭제할까요?')) return;
    TS.api('deleteContract', { id: c.id }).then(function () { TS.toast('삭제했습니다'); load(true); }).catch(function (e) { TS.toast(e.message, true); });
  }
  $('#addContract').addEventListener('click', function () { editContract(); });

  load();
})();
