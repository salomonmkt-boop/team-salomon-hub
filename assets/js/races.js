/* 첫 화면: 대회 일정 보드 */
(function () {
  'use strict';
  var h = TS.h, state = { region: 'domestic', type: 'all', races: [], loaded: false };
  var TYPE_LABEL = { trail: '트레일러닝', road: '로드러닝' };
  var MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  var DAYS = ['일', '월', '화', '수', '목', '금', '토'];
  var s = TS.Session.get(), isAthlete = s && s.role === 'athlete';

  TS.warmUp();
  if (isAthlete) TS.prefetch('me', 60 * 1000);            // 내 페이지를 바로 열 수 있게 미리 받아 둠
  TS.skeleton(TS.$('#raceList'), 4, 'race-skel');

  TS.tabs(document.querySelector('.tabs'), function (name) { state.region = name; render(); });
  document.querySelectorAll('.chip').forEach(function (c) {
    c.addEventListener('click', function () {
      state.type = c.dataset.type;
      document.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', String(x === c)); });
      render();
    });
  });

  TS.loadRaces().then(function (d) {
    state.races = d.races; state.loaded = true;
    TS.$('#updated').textContent = '마지막 업데이트: ' + (d.lastUpdated || '—');
    render();
  }).catch(function (e) {
    TS.clear(TS.$('#raceList')).appendChild(h('div', { class: 'empty' }, e.message));
  });

  /** 이미 참가 예정에 넣은 대회 (캐시에 있을 때만, 서버 호출 없음) */
  function myRaceIds() {
    var me = isAthlete && TS.Cache.peek('me'), ids = {};
    if (me && me.entries) me.entries.forEach(function (e) { if (e.raceId) ids[e.raceId] = true; });
    return ids;
  }

  function render() {
    if (!state.loaded) return;
    var list = TS.clear(TS.$('#raceList'));
    var mine = myRaceIds();
    var items = state.races.filter(function (r) {
      return r.region === state.region && (state.type === 'all' || r.type === state.type);
    });
    if (!items.length) {
      list.appendChild(h('div', { class: 'empty fade-in', style: 'margin-top:16px' }, '아직 발표된 대회 일정이 없습니다. 매주 업데이트됩니다.'));
      return;
    }
    items.forEach(function (r, i) { list.appendChild(row(r, i, mine[r.id])); });
  }

  function row(r, i, joined) {
    var d = new Date(r.date + 'T12:00:00Z');
    var reg = r.registration || {};
    var regText = reg.start || reg.end ? short(reg.start) + ' – ' + short(reg.end) : '링크 참고';
    var period = r.endDate && r.endDate !== r.date ? r.date.slice(5).replace('-', '.') + ' – ' + r.endDate.slice(5).replace('-', '.') : null;
    var link = /^https?:\/\//.test(r.url || '') ? h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' },
      /trailrunners\.kr|ultraracecalendar|marathongo/.test(r.url) ? '대회 정보 ↗' : '공식 사이트 ↗') : null;
    var action = !isAthlete ? null
      : joined ? h('span', { class: 'badge ok' }, '참가 예정')
      : h('a', { class: 'add-entry', href: 'athlete.html?addRace=' + encodeURIComponent(r.id) + '#entries' }, '+ 참가 예정');
    return h('article', { class: 'race rise', style: '--i:' + Math.min(i, 10) },
      h('div', { class: 'race-date', 'aria-label': r.date },
        h('div', { class: 'm' }, MONTHS[d.getUTCMonth()]),
        h('div', { class: 'd' }, String(d.getUTCDate())),
        h('div', { class: 'w' }, d.getUTCFullYear() + ' · ' + DAYS[d.getUTCDay()])),
      h('div', null,
        h('div', { class: 'race-title' },
          h('b', null, r.name),
          h('span', { class: 'badge ' + (r.type === 'trail' ? 'dark' : '') }, TYPE_LABEL[r.type] || r.type)),
        h('div', { class: 'race-sub' }, [r.country, r.city].filter(Boolean).join(' · ') + (period ? '  ·  ' + period : '') + '  ·  ' + TS.dday(r.date)),
        h('div', { class: 'race-info' },
          h('span', null, '거리 ', h('b', null, (r.distances || []).join(' / ') || '미확정')),
          h('span', null, '접수 ', h('b', null, regText))),
        h('div', { class: 'race-foot' },
          h('span', null, (r.status === '미확정' ? h('span', { class: 'badge warn', style: 'margin-right:6px' }, '미확정') : null),
            '출처 ' + (r.source || '—') + ' · ' + (r.updatedAt || '—')),
          h('span', { class: 'race-actions' }, action, link)))
    );
  }
  function short(iso) { return iso ? iso.slice(2).replace(/-/g, '.') : '?'; }
})();
