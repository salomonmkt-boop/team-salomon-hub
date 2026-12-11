/* 공용 유틸: API 호출(+캐시), 세션, 포맷, 화면 도우미, CSV */
(function () {
  'use strict';
  var KEY = 'ts_session';
  var SESSION_MS = 6 * 3600 * 1000;           // 서버 세션 유지 시간과 같게 (6시간)
  var CFG = window.APP_CONFIG || {};

  // ── 저장소 (사파리 개인정보 보호 모드 등에서 실패해도 사이트는 동작) ──
  function store(kind) {
    try { var s = window[kind]; s.setItem('__t', '1'); s.removeItem('__t'); return s; } catch (e) { return null; }
  }
  var LS = store('localStorage'), SS = store('sessionStorage');
  function getJSON(s, k) { try { return s ? JSON.parse(s.getItem(k) || 'null') : null; } catch (e) { return null; } }
  function setJSON(s, k, v) {
    if (!s) return false;
    try { s.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { try { s.removeItem(k); } catch (e2) {} return false; }   // 저장 공간 초과 → 반쯤 써진 값이 남지 않게
  }

  /**
   * 큰 배열(제품 목록 등)을 작게 저장: 키 이름을 한 번만 적고(열 방식),
   * 바로 윗줄과 같은 값(같은 제품의 사이즈별 줄)은 표시만 남깁니다. 보통 크기가 1/4~1/6로 줄어듭니다.
   */
  var SAME = '\u0001';
  function pack(arr) {
    if (!Array.isArray(arr) || arr.length < 50 || typeof arr[0] !== 'object' || arr[0] === null) return arr;
    var keys = [], seen = {};
    arr.forEach(function (o) { Object.keys(o).forEach(function (k) { if (!seen[k]) { seen[k] = 1; keys.push(k); } }); });
    var prev = [];
    var rows = arr.map(function (o) {
      return keys.map(function (k, i) {
        var v = o[k] === undefined ? null : o[k];
        if (v !== null && v === prev[i]) return SAME;
        prev[i] = v; return v;
      });
    });
    return { __packed: 1, keys: keys, rows: rows };
  }
  function unpack(v) {
    if (!v || !v.__packed) return v;
    var prev = [];
    return v.rows.map(function (r) {
      var o = {};
      v.keys.forEach(function (k, i) {
        var x = r[i] === SAME ? prev[i] : r[i];
        prev[i] = x;
        if (x !== null && x !== undefined) o[k] = x;
      });
      return o;
    });
  }
  function del(s, k) { try { if (s) s.removeItem(k); } catch (e) {} }

  // ── 세션: "로그인 유지"를 고르면 이 기기에 6시간 보관, 아니면 탭을 닫을 때 사라짐 ──
  var Session = {
    get: function () {
      var s = getJSON(SS, KEY) || getJSON(LS, KEY);
      if (s && s.exp && s.exp < Date.now()) { Session.clear(); return null; }
      return s;
    },
    set: function (s, remember) {
      s.exp = Date.now() + SESSION_MS;
      Session.clear();
      setJSON(remember ? LS : SS, KEY, s);
    },
    clear: function () { del(SS, KEY); del(LS, KEY); Cache.clearPrivate(); }
  };

  // ── API (Apps Script는 text/plain POST로 호출해야 CORS 사전요청이 생기지 않습니다) ──
  function api(action, data) {
    var url = CFG.API_URL;
    if (!url || url.indexOf('PASTE_') === 0) return Promise.reject(new Error('assets/js/config.js 에 Apps Script 웹 앱 URL을 입력하세요.'));
    var s = Session.get();
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, data: data || {}, token: s ? s.token : undefined })
    }).then(function (r) {
      if (!r.ok) throw new Error('서버에 연결할 수 없습니다. (' + r.status + ')');
      return r.json();
    }, function () {
      throw new Error('인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
    }).then(function (res) {
      if (res.ok) return res.data;
      var err = new Error(res.error || '오류가 발생했습니다.');
      if (res.auth === false) { err.auth = true; Session.clear(); }
      throw err;
    });
  }

  /**
   * 캐시: 같은 데이터를 다시 받지 않도록 브라우저에 잠시 보관합니다.
   * - 공용 데이터(제품·선수 목록)는 localStorage, 개인 데이터는 sessionStorage(로그아웃 시 삭제)
   * - 개인 데이터 키에는 로그인 토큰 일부를 붙여 다른 계정과 섞이지 않게 합니다.
   */
  var PRIVATE = { me: 1, adminData: 1 };
  var Cache = {
    key: function (action) {
      if (!PRIVATE[action]) return 'tsc_' + action;
      var s = Session.get(); return s ? 'tsc_' + action + '_' + String(s.token).slice(-12) : null;
    },
    peek: function (action, maxAge) {
      var k = Cache.key(action); if (!k) return null;
      var c = getJSON(PRIVATE[action] ? SS : LS, k);
      return c && (Date.now() - c.t) < (maxAge || 864e5) ? unpack(c.v) : null;
    },
    age: function (action) {
      var k = Cache.key(action); if (!k) return Infinity;
      var c = getJSON(PRIVATE[action] ? SS : LS, k);
      return c ? Date.now() - c.t : Infinity;
    },
    put: function (action, v) {
      var k = Cache.key(action); if (!k) return;
      var s = PRIVATE[action] ? SS : LS;
      if (!setJSON(s, k, { t: Date.now(), v: pack(v) })) {
        // 그래도 넘치면 오래된 다른 캐시를 비우고 한 번 더
        try { for (var i = s.length - 1; i >= 0; i--) { var kk = s.key(i); if (/^tsc_/.test(kk) && kk !== k) s.removeItem(kk); } } catch (e) {}
        setJSON(s, k, { t: Date.now(), v: pack(v) });
      }
    },
    drop: function (action) { var k = Cache.key(action); if (k) { del(SS, k); del(LS, k); } },
    clearPrivate: function () {
      [SS, LS].forEach(function (s) {
        if (!s) return;
        for (var i = s.length - 1; i >= 0; i--) { var k = s.key(i); if (/^tsc_(me|adminData)_/.test(k)) del(s, k); }
      });
    }
  };

  /**
   * 캐시 우선 호출: fresh 안의 데이터면 서버를 부르지 않고, 오래됐으면 새로 받아 저장합니다.
   * onData를 주면 "캐시로 먼저 그리고 → 새 데이터로 다시 그리기"(stale-while-revalidate)로 동작합니다.
   */
  function cached(action, opts) {
    opts = opts || {};
    var hit = Cache.peek(action, opts.maxAge);
    if (hit && opts.onData) opts.onData(hit, true);
    if (hit && opts.fresh && Cache.peek(action, opts.fresh)) return Promise.resolve(hit);
    var p = inflight[action] || (inflight[action] = api(action, opts.data).then(function (v) {
      delete inflight[action]; Cache.put(action, v); return v;
    }, function (e) { delete inflight[action]; throw e; }));
    return p.then(function (v) { if (opts.onData) opts.onData(v, false); return v; },
      function (e) { if (hit && !e.auth) return hit; throw e; });
  }
  var inflight = {};

  /** 남는 시간에 미리 받아 두기 (다음 화면이 바로 열리게) */
  function prefetch(action, fresh) {
    idle(function () { if (!Cache.peek(action, fresh)) cached(action, { fresh: fresh }).catch(function () {}); });
  }
  function idle(fn) { (window.requestIdleCallback || function (f) { return setTimeout(f, 600); })(fn); }

  /** 서버 예열: Apps Script는 한동안 안 쓰면 첫 응답이 느립니다. 화면을 여는 순간 가볍게 깨워 둡니다. */
  function warmUp() {
    if (!CFG.API_URL || CFG.API_URL.indexOf('PASTE_') === 0) return;
    var last = Number((SS && SS.getItem('ts_warm')) || 0);
    if (Date.now() - last < 4 * 60 * 1000) return;
    try { SS && SS.setItem('ts_warm', String(Date.now())); } catch (e) {}
    fetch(CFG.API_URL, { mode: 'no-cors', cache: 'no-store' }).catch(function () {});
  }

  // ── 포맷 ──
  function won(n) { return (Math.round(Number(n) || 0)).toLocaleString('ko-KR') + '원'; }
  function comma(n) { return (Math.round(Number(n) || 0)).toLocaleString('ko-KR'); }
  function pct(r) { return Math.round((Number(r) || 0) * 100) + '%'; }
  function todayKST() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
  function dday(iso) {
    var d = Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(todayKST() + 'T00:00:00Z')) / 864e5);
    return d === 0 ? 'D-DAY' : d > 0 ? 'D-' + d : 'D+' + (-d);
  }
  function phoneFmt(v) {
    var d = String(v || '').replace(/\D/g, '');
    if (/^02/.test(d)) return d.replace(/^(02)(\d{3,4})(\d{4})$/, '$1-$2-$3');
    return d.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
  }

  // ── DOM 도우미: 문자열은 항상 textContent로 넣어 HTML 주입을 막습니다 ──
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === undefined || c === null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  /** 불러오는 동안 보여 줄 회색 카드 */
  function skeleton(el, n, cls) {
    clear(el);
    for (var i = 0; i < (n || 3); i++) el.appendChild(h('div', { class: 'skel ' + (cls || '') }, h('i'), h('i'), h('i')));
    return el;
  }

  var toastTimer;
  function toast(msg, isError) {
    var t = $('#toast') || document.body.appendChild(h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }));
    t.textContent = msg; t.className = 'toast' + (isError ? ' error' : '');
    void t.offsetWidth; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, isError ? 4500 : 2400);
  }

  /** 로그인이 풀렸을 때: 안내 후 로그인 화면으로 (로그인하면 원래 화면으로 돌아옴) */
  function handleAuth(e) {
    if (!e || !e.auth) return false;
    toast('로그인 시간이 지났습니다. 다시 로그인해 주세요.', true);
    var here = location.pathname.split('/').pop() + location.search + location.hash;
    setTimeout(function () { location.replace('login.html?next=' + encodeURIComponent(here)); }, 1200);
    return true;
  }

  /** 탭: buttons[data-tab] ↔ panels[data-panel]  (←/→ 키로도 이동) */
  function tabs(root, onChange) {
    var btns = Array.prototype.slice.call(root.querySelectorAll('[data-tab]'));
    var scope = root.closest('[data-tabs-scope]') || document;
    var ready = false;   // 처음 열 때는 주소를 바꾸지 않음 (페이지 전환 효과가 끊기지 않게)
    function select(name, focus) {
      btns.forEach(function (b) {
        var on = b.dataset.tab === name;
        b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      });
      scope.querySelectorAll('[data-panel]').forEach(function (p) {
        var show = p.dataset.panel === name;
        if (show && p.hidden) { p.hidden = false; animate(p, 'fade-in'); } else if (!show) p.hidden = true;
      });
      moveInk(root);
      if (onChange) onChange(name);
      if (ready && location.hash.slice(1) !== name) { try { history.replaceState(null, '', location.pathname + location.search + '#' + name); } catch (e) {} }
    }
    btns.forEach(function (b, i) {
      b.addEventListener('click', function () { select(b.dataset.tab); });
      b.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var n = btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length]; select(n.dataset.tab, true);
      });
    });
    var initial = location.hash.slice(1);
    select(btns.some(function (b) { return b.dataset.tab === initial; }) ? initial : btns[0].dataset.tab);
    ready = true;
    window.addEventListener('resize', function () { moveInk(root); });
    return select;
  }
  /** 선택된 탭 밑줄이 미끄러지듯 이동 */
  function moveInk(root) {
    var ink = root.querySelector('.tab-ink') || root.appendChild(h('span', { class: 'tab-ink', 'aria-hidden': 'true' }));
    var on = root.querySelector('[aria-selected="true"]');
    if (!on) return;
    ink.style.width = on.offsetWidth + 'px';
    ink.style.transform = 'translateX(' + (on.offsetLeft - root.scrollLeft) + 'px)';
  }
  function animate(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

  /** 모달 폼. fields: [{name,label,type,required,options,hint,value,attrs,validate,normalize}] */
  function modalForm(opts) {
    return new Promise(function (resolve) {
      var form = h('form', { novalidate: true });
      var inputs = {};
      if (opts.intro) form.appendChild(h('div', { class: 'notice' }, opts.intro));
      opts.fields.forEach(function (f) {
        var id = 'f_' + f.name, input;
        if (f.type === 'select') {
          input = h('select', { id: id, name: f.name }, (f.options || []).map(function (o) {
            var val = typeof o === 'object' ? o.value : o, lab = typeof o === 'object' ? o.label : o;
            return h('option', { value: val, selected: String(f.value) === String(val) }, lab);
          }));
        } else if (f.type === 'textarea') {
          input = h('textarea', { id: id, name: f.name }); input.value = f.value || '';
        } else if (f.type === 'checkbox') {
          input = h('input', { id: id, name: f.name, type: 'checkbox', checked: !!f.value });
          inputs[f.name] = input;
          form.appendChild(h('div', { class: 'field' }, h('label', { class: 'check', for: id }, input, f.label)));
          return;
        } else {
          input = h('input', Object.assign({ id: id, name: f.name, type: f.type || 'text' }, f.attrs || {}));
          input.value = f.value === undefined || f.value === null ? '' : f.value;
        }
        if (f.normalize) input.addEventListener('blur', function () { input.value = f.normalize(input.value); });
        inputs[f.name] = input;
        form.appendChild(h('div', { class: 'field' },
          h('label', { class: 'lbl', for: id }, f.label, f.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null),
          input, f.hint ? h('div', { class: 'hint' }, f.hint) : null, h('div', { class: 'err', hidden: true })));
      });
      var cancel = h('button', { type: 'button', class: 'btn ghost' }, '취소');
      var submit = h('button', { type: 'submit', class: 'btn primary' }, opts.submitLabel || '저장');
      form.appendChild(h('div', { class: 'form-actions' }, cancel, submit));
      var modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title },
        h('div', { class: 'sheet' }, h('h3', null, opts.title), form));
      var opener = document.activeElement;
      function close(v) {
        document.removeEventListener('keydown', esc);
        modal.classList.add('closing');
        setTimeout(function () { modal.remove(); if (opener && opener.focus) opener.focus(); }, reduced() ? 0 : 180);
        resolve(v);
      }
      function esc(e) { if (e.key === 'Escape') close(null); }
      document.addEventListener('keydown', esc);
      cancel.addEventListener('click', function () { close(null); });
      modal.addEventListener('click', function (e) { if (e.target === modal) close(null); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var values = {}, ok = true;
        opts.fields.forEach(function (f) {
          var el = inputs[f.name];
          if (f.normalize && f.type !== 'checkbox') el.value = f.normalize(el.value);
          var v = f.type === 'checkbox' ? el.checked : el.value.trim();
          values[f.name] = v;
          var msg = '';
          if (f.required && !v) msg = f.label + '을(를) 입력하세요.';
          else if (v && f.validate) msg = f.validate(v, values) || '';
          var errEl = el.closest('.field').querySelector('.err');
          if (errEl) { errEl.textContent = msg; errEl.hidden = !msg; }
          el.classList.toggle('invalid', !!msg);
          if (msg && ok) { ok = false; el.focus(); }
        });
        if (!ok) return;
        submit.disabled = true; submit.textContent = '저장 중…';
        Promise.resolve(opts.onSubmit(values)).then(function (r) {
          close(r === undefined ? values : r);
        }).catch(function (err) {
          submit.disabled = false; submit.textContent = opts.submitLabel || '저장';
          if (handleAuth(err)) return;
          toast(err.message, true);
        });
      });
      document.body.appendChild(modal);
      var first = form.querySelector('input,select,textarea'); if (first) first.focus();
    });
  }
  function reduced() { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

  // ── CSV (UTF-8 BOM, 엑셀 수식 주입 방지) ──
  function downloadCSV(filename, headers, rows) {
    function cell(v) {
      var s = v === undefined || v === null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var lines = [headers.map(cell).join(',')].concat(rows.map(function (r) { return r.map(cell).join(','); }));
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = h('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ── 대회 일정 데이터 (한 번 받은 파일은 이 탭에서 다시 받지 않음) ──
  var racesP;
  /**
   * 대회 일정 = data/races.json (해외·직접 입력) + 서버가 매일 모으는 국내 대회(트레일러너들).
   * 서버 목록을 받으면 파일 안의 트레일러너들 항목은 서버 것으로 대신합니다. 서버를 못 읽어도 파일만으로 보여 줍니다.
   */
  function loadRaces() {
    if (racesP) return racesP;
    var file = fetch(CFG.RACES_URL || 'data/races.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('대회 일정을 불러오지 못했습니다.');
      return r.json();
    });
    var auto = cached('races', { fresh: 30 * 60 * 1000 }).catch(function () { return null; });
    return (racesP = Promise.all([file, auto]).then(function (x) {
      var data = x[0], live = x[1];
      if (live && live.races && live.races.length >= 5) {
        var liveRoad = live.races.some(function (r) { return r.region === 'domestic' && r.type === 'road'; });
        // 자동 수집 목록을 앞에 두고, 파일에서는 자동 수집이 대신하는 항목(트레일러너들, 국내 로드)을 뺍니다.
        data = { lastUpdated: live.lastUpdated > (data.lastUpdated || '') ? live.lastUpdated : data.lastUpdated,
                 races: live.races.concat((data.races || []).filter(function (r) {
                   return r.source !== '트레일러너들' && !(liveRoad && r.region === 'domestic' && r.type === 'road');
                 })) };
      }
      return data;
    }).then(function (data) {
      var today = todayKST(), byDate = {};
      // 같은 날짜에 이름이 거의 같은 대회는 하나만 (연도·회차·괄호·띄어쓰기 무시)
      function nkey(n) { return String(n).replace(/\(.*?\)|\[.*?\]/g, '').replace(/20\d\d|제\s*\d+\s*회|\s|[^\w가-힣]/g, '').toLowerCase(); }
      var races = (data.races || []).filter(function (r) {
        var k = nkey(r.name), list = byDate[r.date] || (byDate[r.date] = []);
        if (list.some(function (o) { return k && o && (o.indexOf(k) >= 0 || k.indexOf(o) >= 0); })) return false;
        list.push(k);
        return (r.endDate || r.date) >= today;                                      // 지난 대회 숨김
      }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      return { lastUpdated: data.lastUpdated, races: races };
    }, function (e) { racesP = null; throw e; }));
  }

  function validPin(p) {
    if (!/^\d{6}$/.test(p)) return '숫자 6자리를 입력하세요.';
    if (/^(\d)\1{5}$/.test(p)) return '같은 숫자만 반복할 수 없습니다.';
    var asc = true, desc = true;
    for (var i = 1; i < 6; i++) {
      if (+p[i] !== (+p[i - 1] + 1) % 10) asc = false;
      if (+p[i] !== (+p[i - 1] + 9) % 10) desc = false;
    }
    if (asc || desc) return '연속된 숫자(예: 123456)는 사용할 수 없습니다.';
    return '';
  }

  function logout(to) {
    api('logout').catch(function () {}).then(function () { Session.clear(); location.href = to || 'index.html'; });
  }

  /** 상단 메뉴: 로그인 상태에 맞게 버튼 이름·주소 바꾸기 + 현재 페이지 표시 */
  function initNav() {
    var s = Session.get(), b = $('#loginBtn');
    if (b && s) { b.textContent = s.role === 'admin' ? '관리자' : '내 페이지'; b.href = s.role === 'admin' ? 'admin.html' : 'athlete.html'; }
    var page = location.pathname.split('/').pop() || 'index.html';
    document.querySelectorAll('.topbar nav a').forEach(function (a) {
      if (a.getAttribute('href') === page) a.setAttribute('aria-current', 'page');
    });
  }

  window.TS = { api: api, cached: cached, prefetch: prefetch, Cache: Cache, Session: Session, warmUp: warmUp, store: { local: LS, session: SS, get: getJSON, set: setJSON, del: del },
                won: won, comma: comma, pct: pct, todayKST: todayKST, dday: dday, phoneFmt: phoneFmt, h: h, $: $, clear: clear, skeleton: skeleton,
                toast: toast, handleAuth: handleAuth, tabs: tabs, animate: animate, modalForm: modalForm, downloadCSV: downloadCSV,
                loadRaces: loadRaces, validPin: validPin, logout: logout, initNav: initNav, idle: idle };
  initNav();
})();
