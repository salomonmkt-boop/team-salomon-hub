/* 공용 유틸: API 호출, 세션, 포맷, 화면 도우미, CSV */
(function () {
  'use strict';
  var TOKEN_KEY = 'ts_session';

  // ── 세션 (탭을 닫으면 사라지도록 sessionStorage 사용) ──
  var Session = {
    get: function () { try { return JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null'); } catch (e) { return null; } },
    set: function (s) { try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify(s)); } catch (e) {} },
    clear: function () { try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  };

  // ── API (Apps Script는 text/plain POST로 호출해야 CORS 사전요청이 생기지 않습니다) ──
  function api(action, data) {
    var url = window.APP_CONFIG && window.APP_CONFIG.API_URL;
    if (!url || url.indexOf('PASTE_') === 0) return Promise.reject(new Error('assets/js/config.js 에 Apps Script 웹 앱 URL을 입력하세요.'));
    var s = Session.get();
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, data: data || {}, token: s ? s.token : undefined })
    }).then(function (r) {
      if (!r.ok) throw new Error('서버에 연결할 수 없습니다. (' + r.status + ')');
      return r.json();
    }).then(function (res) {
      if (res.ok) return res.data;
      var err = new Error(res.error || '오류가 발생했습니다.');
      if (res.auth === false) { err.auth = true; Session.clear(); }
      throw err;
    });
  }

  // ── 포맷 ──
  function won(n) { return (Math.round(Number(n) || 0)).toLocaleString('ko-KR') + '원'; }
  function comma(n) { return (Math.round(Number(n) || 0)).toLocaleString('ko-KR'); }
  function pct(r) { return Math.round((Number(r) || 0) * 100) + '%'; }
  function todayKST() {
    var d = new Date(Date.now() + 9 * 3600000);
    return d.toISOString().slice(0, 10);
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

  var toastTimer;
  function toast(msg, isError) {
    var t = $('#toast') || document.body.appendChild(h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }));
    t.textContent = msg; t.className = 'toast' + (isError ? ' error' : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, isError ? 4500 : 2200);
  }

  /** 탭: buttons[data-tab] ↔ panels[data-panel] */
  function tabs(root, onChange) {
    var btns = root.querySelectorAll('[data-tab]');
    function select(name) {
      btns.forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === name)); });
      document.querySelectorAll('[data-panel]').forEach(function (p) { if (p.closest('[data-tabs-scope]') === root.closest('[data-tabs-scope]')) p.hidden = p.dataset.panel !== name; });
      if (onChange) onChange(name);
      try { history.replaceState(null, '', '#' + name); } catch (e) {}
    }
    btns.forEach(function (b) { b.addEventListener('click', function () { select(b.dataset.tab); }); });
    var initial = location.hash.slice(1);
    select(Array.prototype.some.call(btns, function (b) { return b.dataset.tab === initial; }) ? initial : btns[0].dataset.tab);
    return select;
  }

  /** 모달 폼. fields: [{name,label,type,required,options,hint,value,attrs}] */
  function modalForm(opts) {
    return new Promise(function (resolve) {
      var form = h('form', { novalidate: true });
      var inputs = {};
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
      function close(v) { modal.remove(); document.removeEventListener('keydown', esc); resolve(v); }
      function esc(e) { if (e.key === 'Escape') close(null); }
      document.addEventListener('keydown', esc);
      cancel.addEventListener('click', function () { close(null); });
      modal.addEventListener('click', function (e) { if (e.target === modal) close(null); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var values = {}, ok = true;
        opts.fields.forEach(function (f) {
          var el = inputs[f.name];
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
          toast(err.message, true);
        });
      });
      document.body.appendChild(modal);
      var first = form.querySelector('input,select,textarea'); if (first) first.focus();
    });
  }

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

  // ── 대회 일정 데이터 ──
  function loadRaces() {
    return fetch(window.APP_CONFIG.RACES_URL, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('대회 일정을 불러오지 못했습니다.');
      return r.json();
    }).then(function (data) {
      var today = todayKST(), seen = {};
      var races = (data.races || []).filter(function (r) {
        var key = String(r.name).replace(/\s+/g, '').toLowerCase() + '|' + r.date; // 대회명+일자 기준 중복 제거
        if (seen[key]) return false; seen[key] = true;
        return (r.endDate || r.date) >= today;                                      // 지난 대회 숨김
      }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      return { lastUpdated: data.lastUpdated, races: races };
    });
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

  window.TS = { api: api, Session: Session, won: won, comma: comma, pct: pct, todayKST: todayKST, h: h, $: $, clear: clear,
                toast: toast, tabs: tabs, modalForm: modalForm, downloadCSV: downloadCSV, loadRaces: loadRaces, validPin: validPin, logout: logout };
})();
