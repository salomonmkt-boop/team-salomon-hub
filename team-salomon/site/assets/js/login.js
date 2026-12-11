/* 로그인: 선수(이름 입력 → 최초면 비밀번호 설정, 아니면 입력) · 관리자 */
(function () {
  'use strict';
  var $ = TS.$, current = null; // { name, needsSetup }
  TS.tabs(document.querySelector('.tabs'));

  function showErr(id, msg) { var el = $('#' + id); el.textContent = msg || ''; el.hidden = !msg; return false; }
  ['#pin', '#pin2'].forEach(function (id) {
    $(id).addEventListener('input', function (e) { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  });

  // 1단계: 이름
  $('#nameForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('#name').value.trim();
    if (!name) return showErr('nameErr', '이름을 입력하세요.');
    var btn = e.target.querySelector('button'); btn.disabled = true;
    TS.api('loginCheck', { name: name }).then(function (r) {
      current = r; showErr('nameErr', '');
      $('#whoName').textContent = r.name + ' 선수';
      $('#setupNotice').hidden = !r.needsSetup;
      $('#pin2Field').hidden = !r.needsSetup;
      $('#pinLabel').textContent = r.needsSetup ? '새 비밀번호 (숫자 6자리)' : '비밀번호';
      $('#pin').setAttribute('autocomplete', r.needsSetup ? 'new-password' : 'current-password');
      $('#pinSubmit').textContent = r.needsSetup ? '비밀번호 설정하고 시작하기' : '로그인';
      $('#nameForm').hidden = true; $('#pinForm').hidden = false;
      $('#pin').value = ''; $('#pin2').value = ''; $('#pin').focus();
    }).catch(function (err) { showErr('nameErr', err.message); }).then(function () { btn.disabled = false; });
  });

  $('#changeName').addEventListener('click', function () {
    current = null; showErr('pinErr', '');
    $('#pinForm').hidden = true; $('#nameForm').hidden = false; $('#name').focus();
  });

  // 2단계: 비밀번호
  $('#pinForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!current) return;
    var pin = $('#pin').value, req;
    if (current.needsSetup) {
      var msg = TS.validPin(pin);
      if (msg) return showErr('pinErr', msg);
      if (pin !== $('#pin2').value) return showErr('pinErr', '비밀번호 확인이 일치하지 않습니다.');
      req = TS.api('setupPassword', { name: current.name, pin: pin });
    } else {
      if (!/^\d{6}$/.test(pin)) return showErr('pinErr', '숫자 6자리를 입력하세요.');
      req = TS.api('login', { name: current.name, pin: pin });
    }
    var btn = $('#pinSubmit'); btn.disabled = true;
    req.then(function (r) {
      TS.Session.set({ token: r.token, role: 'athlete', name: r.name });
      location.href = 'athlete.html';
    }).catch(function (err) {
      btn.disabled = false; $('#pin').value = ''; $('#pin2').value = ''; showErr('pinErr', err.message);
    });
  });

  $('#adminForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var pw = $('#adminPw').value;
    if (!pw) return showErr('adminErr', '비밀번호를 입력하세요.');
    var btn = e.target.querySelector('button'); btn.disabled = true;
    TS.api('adminLogin', { password: pw }).then(function (r) {
      TS.Session.set({ token: r.token, role: 'admin' });
      location.href = 'admin.html';
    }).catch(function (err) { btn.disabled = false; $('#adminPw').value = ''; showErr('adminErr', err.message); });
  });
})();
