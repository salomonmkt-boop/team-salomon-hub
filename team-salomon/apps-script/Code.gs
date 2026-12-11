/**
 * TEAM SALOMON 선수 관리 — Apps Script 백엔드 (v1)
 *
 * 이 스크립트는 "새 스프레드시트"에 붙여 넣어 사용합니다.
 *  1) 메뉴 [팀 살로몬] > [① 시트 만들기]           : 탭·머리글 생성 + 팀 살로몬 선수 명단 등록
 *  2) 메뉴 [팀 살로몬] > [② 관리자 비밀번호 설정]  : 관리자 로그인 비밀번호
 *  3) 메뉴 [팀 살로몬] > [③ 테스트용 샘플 데이터]  : 가상 선수·주문 (선택, 테스트 후 삭제)
 *  4) [배포] > [새 배포] > 웹 앱 (실행: 나 / 액세스: 모든 사용자)
 *
 * 선수 추가: [선수] 탭 맨 아래 줄에 "이름"만 적으면 됩니다. 선수ID·상태는 자동으로 채워집니다.
 * 로그인: 선수는 이름을 입력하고, 처음 로그인할 때 본인이 숫자 6자리 비밀번호를 정합니다.
 *
 * 보안 원칙
 *  - 스프레드시트 자체는 비공개(공유 "제한됨")로 둡니다. 웹 앱만 시트에 접근합니다.
 *  - 선수 요청은 세션 토큰으로만 신원을 판단합니다. 클라이언트가 보낸 선수ID는 신뢰하지 않습니다.
 *  - 선수에게는 본인 행만 골라서 내려 보냅니다. 다른 선수 데이터는 응답에 포함되지 않습니다.
 *  - 비밀번호는 HMAC-SHA256(서버 비밀키 + 선수별 salt, 반복) 해시로만 저장합니다.
 */

// ───────────────────────── 설정 ─────────────────────────
var TZ = 'Asia/Seoul';
var SESSION_SECONDS = 6 * 60 * 60;   // 로그인 유지 6시간 (CacheService 최대치)
var MAX_FAILS = 5;                   // 연속 실패 허용 횟수
var LOCK_MINUTES = 10;               // 잠금 시간
var HASH_ITER = 1000;                // 해시 반복 횟수
var ORDER_CATEGORIES = ['팀 살로몬', '스키협회', '셀럽 / 인플루언서', '기타'];
var ORDER_STATUSES = ['요청', '출고', '수령', '취소'];
var DELIVERY_METHODS = ['택배', '퀵', '묶음 퀵', '방문수령', '직접전달'];

// 시트(탭) 정의 — 열을 추가할 때는 맨 뒤에 붙이면 기존 데이터와 호환됩니다.
var SHEETS = {
  athletes:  { name: '선수',     cols: ['선수ID', '이름', '연락처', '주종목', '상태', '메모', '등록일',
                                       '비밀번호해시', '실패횟수', '잠금해제시각', '비밀번호설정일'] },
  contracts: { name: '계약',     cols: ['계약ID', '선수ID', '계약명', '시작일', '종료일', '지원한도', '메모'] },
  orders:    { name: '출고신청', cols: ['항목ID', '접수번호', '접수일시', '신청구분', '소속', '선수ID', '신청자',
                                       '지원구매', '상품명', '품번', '컬러', '사이즈', '수량', '정상가', '소계',
                                       '상태', '수령인', '연락처', '주소', '우편번호', '배송방법', '요청메모', '관리자메모'] },
  results:   { name: '대회기록', cols: ['기록ID', '선수ID', '대회명', '일자', '종목거리', '기록', '전체순위', '부문순위', '비고', '수정일시'] },
  entries:   { name: '참가예정', cols: ['참가ID', '선수ID', '대회ID', '대회명', '일자', '장소', '종목거리', '참가확정', '지원요청메모', '수정일시'] },
  products:  { name: '제품',     cols: ['품번', '상품명', '컬러', '사이즈', '정상가', '재고'] }
};

// 팀 살로몬 선수 명단 (① 시트 만들기 때 없는 이름만 추가됩니다)
var ROSTER = ['김다슬', '김수용', '김해주', '오혜성', '정선호', '조계훈', '조소영', '지명규', '테라다 미나', '이규환',
              '정상민', '김용수', '김종진', '오현승', '정유진', '이태우', '노승준', '장동국', '이인식', '이현주',
              '이형모', '김미선', '이세민', '신사흰', '조세호'];

// ───────────────────────── 메뉴 ─────────────────────────
function onOpen() {
  SpreadsheetApp.getUi().createMenu('팀 살로몬')
    .addItem('① 시트 만들기 + 선수 명단 등록', 'setupSheets')
    .addItem('② 관리자 비밀번호 설정', 'setAdminPasswordPrompt')
    .addItem('③ 테스트용 샘플 데이터', 'insertSampleData')
    .addSeparator()
    .addItem('선수 비밀번호 초기화', 'resetPasswordPrompt')
    .addToUi();
}

function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  Object.keys(SHEETS).forEach(function (key) {
    var def = SHEETS[key];
    var sh = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.cols.length).setValues([def.cols]).setFontWeight('bold').setBackground('#111111').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    // 모든 칸을 "일반 텍스트"로: 날짜·기록(hh:mm:ss)이 자동 변환되지 않게 합니다.
    sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), def.cols.length).setNumberFormat('@');
  });
  var first = ss.getSheetByName('Sheet1') || ss.getSheetByName('시트1');
  if (first && ss.getSheets().length > 1 && first.getLastRow() === 0) ss.deleteSheet(first);
  // 비밀번호 해시용 서버 비밀키(pepper). 시트가 유출돼도 이 값 없이는 비밀번호를 대입해 볼 수 없습니다.
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PEPPER')) props.setProperty('PEPPER', randomHex_(32));
  var added = addRoster_(ROSTER);
  toast_('시트를 만들고 선수 ' + added + '명을 등록했습니다. 다음: ② 관리자 비밀번호 설정');
}

/** 명단에서 아직 없는 이름만 추가합니다. 추가한 인원 수를 반환합니다. */
function addRoster_(names) {
  var t = table_('athletes'), existing = {};
  t.rows.forEach(function (r) { existing[normName_(r.obj['이름'])] = true; });
  var rows = [];
  names.forEach(function (n) {
    if (!n || existing[normName_(n)]) return;
    existing[normName_(n)] = true;
    rows.push({ '이름': n });
  });
  if (rows.length) t.appendMany(rows);
  ensureAthleteIds_();
  return rows.length;
}

/** [선수] 탭에 이름만 적힌 행이 있으면 선수ID·상태·등록일을 채웁니다. */
function ensureAthleteIds_() {
  var t = table_('athletes');
  var missing = t.rows.filter(function (r) { return String(r.obj['이름']).trim() && !String(r.obj['선수ID']).trim(); });
  if (!missing.length) return t;
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    t = table_('athletes');
    t.rows.forEach(function (r) {
      if (!String(r.obj['이름']).trim() || String(r.obj['선수ID']).trim()) return;
      t.update(r, { '선수ID': nextId_(t, '선수ID', 'TS', 3), '상태': r.obj['상태'] || '활성', '등록일': r.obj['등록일'] || todayStr_(), '실패횟수': 0 });
    });
    return t;
  } finally { lock.releaseLock(); }
}

/** 이름 비교용: 공백 제거, 대소문자 무시 */
function normName_(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }

/** 이름으로 활성 선수 1명을 찾습니다. 동명이인이면 오류. */
function findAthleteByName_(t, name) {
  var key = normName_(name);
  if (!key) fail_('이름을 입력하세요.');
  var found = t.rows.filter(function (r) { return normName_(r.obj['이름']) === key && r.obj['상태'] !== '비활성'; });
  if (!found.length) fail_('등록된 선수 이름이 아닙니다. 이름을 확인하거나 담당자에게 문의하세요.');
  if (found.length > 1) fail_('같은 이름이 2명 이상 등록되어 있습니다. 담당자에게 문의하세요.');
  return found[0];
}

function setAdminPasswordPrompt() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('관리자 비밀번호 설정', '8자 이상, 영문과 숫자를 섞어 입력하세요.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var pw = r.getResponseText();
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(pw)) { ui.alert('8자 이상, 영문과 숫자를 모두 포함해야 합니다.'); return; }
  setAdminPassword_(pw);
  ui.alert('관리자 비밀번호를 저장했습니다.');
}

function setAdminPassword_(pw) {
  var salt = randomHex_(16);
  PropertiesService.getScriptProperties().setProperty('ADMIN_HASH', makeHash_(pw, salt));
}

function resetPasswordPrompt() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('선수 비밀번호 초기화', '선수 이름 또는 선수ID를 입력하세요', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  try {
    var name = resetAthletePassword_(r.getResponseText().trim());
    ui.alert(name + ' 선수의 비밀번호를 초기화했습니다. 다음 로그인 때 새 비밀번호를 정하게 됩니다.');
  } catch (e) { ui.alert(e.message); }
}

// ───────────────────────── 웹 앱 진입점 ─────────────────────────
function doGet() {
  return json_({ ok: true, service: 'team-salomon', version: 1 });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: '잘못된 요청입니다.' }); }
  var action = String(req.action || '');
  var handler = ROUTES[action];
  if (!handler) return json_({ ok: false, error: '알 수 없는 요청입니다.' });
  try {
    var session = null;
    if (handler.role) {
      session = getSession_(req.token);
      if (!session) return json_({ ok: false, error: '로그인이 필요합니다.', auth: false });
      if (session.role !== handler.role) return json_({ ok: false, error: '권한이 없습니다.', auth: false });
    } else if (req.token) {
      session = getSession_(req.token); // 선택적 (신청서에서 로그인한 선수 정보 사용)
    }
    var data = handler.fn(req.data || {}, session, req.token);
    return json_({ ok: true, data: data });
  } catch (err) {
    if (err && err.userMessage) return json_({ ok: false, error: err.userMessage });
    console.error(err && err.stack || err);
    return json_({ ok: false, error: '처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' });
  }
}

// role 이 없으면 로그인 없이 호출 가능
var ROUTES = {
  publicAthletes: { fn: apiPublicAthletes },
  products:       { fn: apiProducts },
  submitOrder:    { fn: apiSubmitOrder },
  loginCheck:     { fn: apiLoginCheck },
  setupPassword:  { fn: apiSetupPassword },
  login:          { fn: apiLogin },
  adminLogin:     { fn: apiAdminLogin },
  logout:         { fn: apiLogout },

  me:             { role: 'athlete', fn: apiMe },
  saveResult:     { role: 'athlete', fn: apiSaveResult },
  deleteResult:   { role: 'athlete', fn: apiDeleteResult },
  saveEntry:      { role: 'athlete', fn: apiSaveEntry },
  deleteEntry:    { role: 'athlete', fn: apiDeleteEntry },

  adminData:      { role: 'admin', fn: apiAdminData },
  saveAthlete:    { role: 'admin', fn: apiSaveAthlete },
  resetPassword:  { role: 'admin', fn: apiResetPassword },
  saveContract:   { role: 'admin', fn: apiSaveContract },
  deleteContract: { role: 'admin', fn: apiDeleteContract },
  setOrderStatus: { role: 'admin', fn: apiSetOrderStatus }
};

// ───────────────────────── 공개 API ─────────────────────────
function apiPublicAthletes() {
  // 신청서의 선수 선택용: 이름과 ID만 공개합니다. 연락처 등은 포함하지 않습니다.
  return ensureAthleteIds_().rows.map(function (r) { return r.obj; })
    .filter(function (a) { return a['상태'] !== '비활성'; })
    .map(function (a) { return { id: a['선수ID'], name: a['이름'] }; });
}

/** 로그인 1단계: 이름 확인 → 처음이면 비밀번호 설정, 아니면 비밀번호 입력 */
function apiLoginCheck(d) {
  var row = findAthleteByName_(ensureAthleteIds_(), d.name);
  return { name: row.obj['이름'], needsSetup: !row.obj['비밀번호해시'] };
}

function apiProducts() {
  return readAll_('products').map(function (p) {
    return { code: p['품번'], name: p['상품명'], color: p['컬러'], size: p['사이즈'], price: num_(p['정상가']), stock: num_(p['재고']) };
  });
}

/** 최초 로그인: 비밀번호가 없는 선수만 본인 비밀번호를 정할 수 있습니다. 이후 이 번호는 이 선수에게만 유효합니다. */
function apiSetupPassword(d) {
  ensureAthleteIds_();
  validatePin_(d.pin);
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_('athletes');
    var row = findAthleteByName_(t, d.name);
    if (row.obj['비밀번호해시']) fail_('이미 비밀번호가 설정되어 있습니다. 비밀번호를 입력해 로그인하세요.');
    t.update(row, {
      '비밀번호해시': makeHash_(d.pin, randomHex_(16)), '실패횟수': 0, '잠금해제시각': '', '비밀번호설정일': nowStr_()
    });
    return { token: createSession_({ role: 'athlete', athleteId: row.obj['선수ID'], name: row.obj['이름'] }), name: row.obj['이름'] };
  } finally { lock.releaseLock(); }
}

function apiLogin(d) {
  ensureAthleteIds_();
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_('athletes');
    var row = findAthleteByName_(t, d.name);
    if (!row.obj['비밀번호해시']) fail_('처음 로그인하시는 경우 비밀번호를 먼저 설정해 주세요.');
    checkLock_(row.obj);
    if (!/^\d{6}$/.test(String(d.pin || '')) || !verifyHash_(String(d.pin), row.obj['비밀번호해시'])) {
      var left = registerFail_(t, row);
      fail_(left > 0 ? '비밀번호가 올바르지 않습니다. (남은 시도 ' + left + '회)'
                     : '5회 연속 틀려 ' + LOCK_MINUTES + '분간 잠겼습니다.');
    }
    if (num_(row.obj['실패횟수']) !== 0 || row.obj['잠금해제시각']) t.update(row, { '실패횟수': 0, '잠금해제시각': '' });
    return { token: createSession_({ role: 'athlete', athleteId: row.obj['선수ID'], name: row.obj['이름'] }), name: row.obj['이름'] };
  } finally { lock.releaseLock(); }
}

function apiAdminLogin(d) {
  var props = PropertiesService.getScriptProperties();
  var lockUntil = Number(props.getProperty('ADMIN_LOCK_UNTIL') || 0);
  if (lockUntil > Date.now()) fail_('로그인이 잠겨 있습니다. ' + minutesLeft_(lockUntil) + '분 후 다시 시도하세요.');
  var hash = props.getProperty('ADMIN_HASH');
  if (!hash) fail_('관리자 비밀번호가 아직 설정되지 않았습니다. 스프레드시트 메뉴에서 설정하세요.');
  if (!verifyHash_(String(d.password || ''), hash)) {
    var fails = Number(props.getProperty('ADMIN_FAILS') || 0) + 1;
    if (fails >= MAX_FAILS) {
      props.setProperties({ ADMIN_FAILS: '0', ADMIN_LOCK_UNTIL: String(Date.now() + LOCK_MINUTES * 60000) });
      fail_('5회 연속 틀려 ' + LOCK_MINUTES + '분간 잠겼습니다.');
    }
    props.setProperty('ADMIN_FAILS', String(fails));
    fail_('비밀번호가 올바르지 않습니다. (남은 시도 ' + (MAX_FAILS - fails) + '회)');
  }
  props.setProperties({ ADMIN_FAILS: '0', ADMIN_LOCK_UNTIL: '0' });
  return { token: createSession_({ role: 'admin' }) };
}

function apiLogout(d, s, token) {
  if (token) CacheService.getScriptCache().remove('s_' + token);
  return true;
}

function apiSubmitOrder(d, session) {
  var category = String(d.category || '');
  if (ORDER_CATEGORIES.indexOf(category) < 0) fail_('신청 구분을 선택하세요.');
  var athleteId = '', applicant = str_(d.applicant, 40), org = str_(d.org, 60);

  if (category === '팀 살로몬') {
    // 로그인한 선수라면 세션의 선수ID를 우선 사용합니다.
    athleteId = session && session.role === 'athlete' ? session.athleteId : String(d.athleteId || '');
    var a = table_('athletes').find('선수ID', athleteId);
    if (!a || a.obj['상태'] === '비활성') fail_('선수 목록에서 이름을 선택하세요.');
    applicant = a.obj['이름']; org = '팀 살로몬';
  }
  if (!applicant) fail_('신청자 이름을 입력하세요.');
  if (!org) fail_('소속 / 단체명을 입력하세요.');
  var supportType = category === '팀 살로몬' ? (d.supportType === '구매' ? '구매' : '지원') : '';

  var ship = d.shipping || {};
  var recipient = str_(ship.recipient, 40), phone = str_(ship.phone, 30), address = str_(ship.address, 200), zip = str_(ship.zip, 10);
  var method = DELIVERY_METHODS.indexOf(ship.method) >= 0 ? ship.method : '';
  if (!method) fail_('배송 방법을 선택하세요.');
  if (!recipient || !phone) fail_('수령인과 연락처를 입력하세요.');
  if (!/^[0-9\-+ ]{9,20}$/.test(phone)) fail_('연락처 형식이 올바르지 않습니다.');
  var needsAddress = method === '택배' || method === '퀵' || method === '묶음 퀵';
  if (needsAddress && (!address || !zip)) fail_('주소와 우편번호를 입력하세요.');

  var items = Array.isArray(d.items) ? d.items : [];
  if (!items.length || items.length > 30) fail_('제품을 1개 이상 선택하세요.');
  var products = apiProducts();
  var lines = items.map(function (it) {
    var p = products.filter(function (x) { return x.code === it.code && x.color === it.color && x.size === it.size; })[0];
    if (!p) fail_('선택한 제품 정보를 찾을 수 없습니다: ' + str_(it.code, 30));
    var qty = Math.floor(Number(it.qty));
    if (!(qty >= 1 && qty <= 99)) fail_('수량은 1~99 사이로 입력하세요.');
    if (p.stock !== null && qty > p.stock) fail_(p.name + ' (' + p.color + '/' + p.size + ') 재고가 부족합니다. 현재 ' + p.stock + '개');
    return { p: p, qty: qty };
  });

  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var orderNo = 'SAL-' + Utilities.formatDate(new Date(), TZ, 'yyMMdd') + '-' + randomCode_(4);
    var now = nowStr_();
    var t = table_('orders');
    var rows = lines.map(function (l, i) {
      return {
        '항목ID': orderNo + '-' + (i + 1), '접수번호': orderNo, '접수일시': now, '신청구분': category, '소속': org,
        '선수ID': athleteId, '신청자': applicant, '지원구매': supportType, '상품명': l.p.name, '품번': l.p.code,
        '컬러': l.p.color, '사이즈': l.p.size, '수량': l.qty, '정상가': l.p.price, '소계': l.p.price * l.qty,
        '상태': '요청', '수령인': recipient, '연락처': phone, '주소': address, '우편번호': zip,
        '배송방법': method, '요청메모': str_(d.memo, 300), '관리자메모': ''
      };
    });
    t.appendMany(rows);
    return { orderNo: orderNo, receivedAt: now, count: rows.length };
  } finally { lock.releaseLock(); }
}

// ───────────────────────── 선수 API (본인 데이터만) ─────────────────────────
function apiMe(d, s) {
  var me = table_('athletes').find('선수ID', s.athleteId);
  if (!me) fail_('선수 정보를 찾을 수 없습니다.');
  var orders = readAll_('orders').filter(ownedBy_(s.athleteId));
  var contracts = readAll_('contracts').filter(ownedBy_(s.athleteId));
  return {
    profile: { id: me.obj['선수ID'], name: me.obj['이름'], phone: me.obj['연락처'], discipline: me.obj['주종목'] },
    orders: orders.map(orderOut_),
    contracts: contracts.map(function (c) { return contractOut_(c, orders); }),
    results: readAll_('results').filter(ownedBy_(s.athleteId)).map(resultOut_),
    entries: readAll_('entries').filter(ownedBy_(s.athleteId)).map(entryOut_)
  };
}

function apiSaveResult(d, s) {
  var v = {
    '대회명': req_(str_(d.name, 100), '대회명'), '일자': reqDate_(d.date, '일자'), '종목거리': req_(str_(d.distance, 50), '종목·거리'),
    '기록': validTime_(d.time), '전체순위': optRank_(d.rankOverall, '전체 순위'), '부문순위': optRank_(d.rankCategory, '부문 순위'),
    '비고': str_(d.note, 300), '수정일시': nowStr_()
  };
  return upsertOwned_('results', '기록ID', 'R', d.id, s.athleteId, v);
}

function apiDeleteResult(d, s) { return deleteOwned_('results', '기록ID', d.id, s.athleteId); }

function apiSaveEntry(d, s) {
  var v = {
    '대회ID': str_(d.raceId, 40), '대회명': req_(str_(d.name, 100), '대회명'), '일자': reqDate_(d.date, '일자'),
    '장소': str_(d.place, 80), '종목거리': req_(str_(d.distance, 50), '종목·거리'),
    '참가확정': d.confirmed === true || d.confirmed === 'Y' ? 'Y' : 'N', '지원요청메모': str_(d.memo, 500), '수정일시': nowStr_()
  };
  return upsertOwned_('entries', '참가ID', 'E', d.id, s.athleteId, v);
}

function apiDeleteEntry(d, s) { return deleteOwned_('entries', '참가ID', d.id, s.athleteId); }

// ───────────────────────── 관리자 API ─────────────────────────
function apiAdminData() {
  var orders = readAll_('orders');
  return {
    athletes: ensureAthleteIds_().rows.map(function (r) { return r.obj; }).map(function (a) {
      return {
        id: a['선수ID'], name: a['이름'], phone: a['연락처'], discipline: a['주종목'], status: a['상태'] || '활성',
        memo: a['메모'], createdAt: dateStr_(a['등록일']), passwordSet: !!a['비밀번호해시'],
        passwordSetAt: String(a['비밀번호설정일'] || ''), locked: num_(a['잠금해제시각']) > Date.now()
      };
    }),
    contracts: readAll_('contracts').map(function (c) {
      return contractOut_(c, orders.filter(ownedBy_(c['선수ID'])));
    }),
    orders: orders.map(function (o) {
      var x = orderOut_(o);
      x.category = o['신청구분']; x.org = o['소속']; x.athleteId = o['선수ID']; x.applicant = o['신청자'];
      x.recipient = o['수령인']; x.phone = o['연락처']; x.address = o['주소']; x.zip = o['우편번호'];
      x.method = o['배송방법']; x.memo = o['요청메모']; x.adminMemo = o['관리자메모'];
      return x;
    }),
    results: readAll_('results').map(function (r) { var x = resultOut_(r); x.athleteId = r['선수ID']; return x; }),
    entries: readAll_('entries').map(function (r) { var x = entryOut_(r); x.athleteId = r['선수ID']; return x; }),
    statuses: ORDER_STATUSES
  };
}

function apiSaveAthlete(d) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_('athletes');
    var v = {
      '이름': req_(str_(d.name, 30), '이름'), '연락처': str_(d.phone, 30),
      '주종목': ['트레일러닝', '로드러닝', '트레일·로드'].indexOf(d.discipline) >= 0 ? d.discipline : '',
      '상태': d.status === '비활성' ? '비활성' : '활성', '메모': str_(d.memo, 300)
    };
    // 로그인은 이름으로 하므로 같은 이름(공백 무시)은 한 명만 허용
    var dup = t.rows.filter(function (r) { return normName_(r.obj['이름']) === normName_(v['이름']) && r.obj['선수ID'] !== d.id; });
    if (dup.length) fail_('같은 이름의 선수가 이미 있습니다. 구분할 수 있게 이름 뒤에 표시를 붙여 주세요. (예: 김수용B)');
    if (d.id) {
      var row = t.find('선수ID', d.id);
      if (!row) fail_('선수를 찾을 수 없습니다.');
      t.update(row, v);
      return { id: d.id };
    }
    var id = nextId_(t, '선수ID', 'TS', 3);
    v['선수ID'] = id; v['등록일'] = todayStr_(); v['실패횟수'] = 0;
    t.appendMany([v]);
    return { id: id };
  } finally { lock.releaseLock(); }
}

function apiResetPassword(d) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { return { name: resetAthletePassword_(d.athleteId) }; } finally { lock.releaseLock(); }
}

/** 선수ID 또는 이름으로 비밀번호를 지웁니다. 다음 로그인 때 선수가 새로 설정합니다. */
function resetAthletePassword_(idOrName) {
  var t = table_('athletes');
  var row = t.find('선수ID', idOrName) || findAthleteByName_(t, idOrName);
  t.update(row, { '비밀번호해시': '', '실패횟수': 0, '잠금해제시각': '', '비밀번호설정일': '' });
  return row.obj['이름'];
}

function apiSaveContract(d) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_('contracts');
    if (!table_('athletes').find('선수ID', d.athleteId)) fail_('선수를 선택하세요.');
    var start = reqDate_(d.start, '시작일'), end = reqDate_(d.end, '종료일');
    if (end < start) fail_('종료일이 시작일보다 빠릅니다.');
    var limit = Math.round(Number(d.limit));
    if (!(limit >= 0)) fail_('지원 한도를 숫자로 입력하세요.');
    var v = { '선수ID': d.athleteId, '계약명': req_(str_(d.name, 60), '계약명'), '시작일': start, '종료일': end, '지원한도': limit, '메모': str_(d.memo, 300) };
    if (d.id) {
      var row = t.find('계약ID', d.id);
      if (!row) fail_('계약을 찾을 수 없습니다.');
      t.update(row, v);
      return { id: d.id };
    }
    v['계약ID'] = nextId_(t, '계약ID', 'C', 4);
    t.appendMany([v]);
    return { id: v['계약ID'] };
  } finally { lock.releaseLock(); }
}

function apiDeleteContract(d) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_('contracts'); var row = t.find('계약ID', d.id);
    if (!row) fail_('계약을 찾을 수 없습니다.');
    t.remove(row); return true;
  } finally { lock.releaseLock(); }
}

function apiSetOrderStatus(d) {
  if (ORDER_STATUSES.indexOf(d.status) < 0) fail_('상태 값이 올바르지 않습니다.');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_('orders'); var row = t.find('항목ID', d.itemId);
    if (!row) fail_('주문을 찾을 수 없습니다.');
    var v = { '상태': d.status };
    if (d.adminMemo !== undefined) v['관리자메모'] = str_(d.adminMemo, 300);
    t.update(row, v); return true;
  } finally { lock.releaseLock(); }
}

// ───────────────────────── 변환 / 계산 ─────────────────────────
function orderOut_(o) {
  return {
    itemId: o['항목ID'], orderNo: o['접수번호'], date: dateStr_(o['접수일시']), receivedAt: String(o['접수일시']),
    code: o['품번'], name: o['상품명'], color: o['컬러'], size: o['사이즈'], qty: num_(o['수량']) || 0,
    price: num_(o['정상가']) || 0, supportType: o['지원구매'], status: o['상태'] || '요청'
  };
}

/** 사용액 = 계약 기간 내 접수된 '지원' 주문의 정상가 × 수량 합계 (취소 제외) */
function contractOut_(c, athleteOrders) {
  var start = dateStr_(c['시작일']), end = dateStr_(c['종료일']);
  var used = 0;
  athleteOrders.forEach(function (o) {
    var od = dateStr_(o['접수일시']);
    if (o['지원구매'] === '지원' && o['상태'] !== '취소' && od >= start && od <= end) {
      used += (num_(o['정상가']) || 0) * (num_(o['수량']) || 0);
    }
  });
  var limit = num_(c['지원한도']) || 0;
  return {
    id: c['계약ID'], athleteId: c['선수ID'], name: c['계약명'], start: start, end: end, limit: limit,
    used: used, remaining: limit - used, rate: limit > 0 ? used / limit : (used > 0 ? 9.99 : 0), memo: c['메모']
  };
}

function resultOut_(r) {
  return { id: r['기록ID'], name: r['대회명'], date: dateStr_(r['일자']), distance: r['종목거리'], time: String(r['기록'] || ''),
           rankOverall: String(r['전체순위'] || ''), rankCategory: String(r['부문순위'] || ''), note: r['비고'] };
}

function entryOut_(r) {
  return { id: r['참가ID'], raceId: r['대회ID'], name: r['대회명'], date: dateStr_(r['일자']), place: r['장소'],
           distance: r['종목거리'], confirmed: r['참가확정'] === 'Y', memo: r['지원요청메모'] };
}

function ownedBy_(athleteId) { return function (r) { return String(r['선수ID']) === String(athleteId); }; }

function upsertOwned_(key, idCol, prefix, id, athleteId, values) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_(key);
    if (id) {
      var row = t.find(idCol, id);
      // 소유자 확인: 다른 선수의 행이면 "없음"과 같은 응답을 줍니다.
      if (!row || String(row.obj['선수ID']) !== String(athleteId)) fail_('항목을 찾을 수 없습니다.');
      t.update(row, values);
      return { id: id };
    }
    values[idCol] = prefix + Utilities.formatDate(new Date(), TZ, 'yyMMdd') + randomCode_(5);
    values['선수ID'] = athleteId;
    t.appendMany([values]);
    return { id: values[idCol] };
  } finally { lock.releaseLock(); }
}

function deleteOwned_(key, idCol, id, athleteId) {
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var t = table_(key); var row = t.find(idCol, id);
    if (!row || String(row.obj['선수ID']) !== String(athleteId)) fail_('항목을 찾을 수 없습니다.');
    t.remove(row); return true;
  } finally { lock.releaseLock(); }
}

// ───────────────────────── 시트 접근 헬퍼 ─────────────────────────
function table_(key) {
  var def = SHEETS[key];
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(def.name);
  if (!sh) fail_('"' + def.name + '" 시트가 없습니다. 메뉴에서 ① 시트 만들기를 실행하세요.');
  var values = sh.getDataRange().getValues();
  var header = values[0].map(String);
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    if (values[i].join('') === '') continue;
    var o = {}; header.forEach(function (h, j) { o[h] = values[i][j]; });
    rows.push({ rowIndex: i + 1, obj: o });
  }
  return {
    rows: rows,
    find: function (col, val) {
      if (val === undefined || val === null || val === '') return null;
      for (var k = 0; k < rows.length; k++) if (String(rows[k].obj[col]) === String(val)) return rows[k];
      return null;
    },
    update: function (row, patch) {
      Object.keys(patch).forEach(function (col) {
        var c = header.indexOf(col);
        if (c < 0) return;
        sh.getRange(row.rowIndex, c + 1).setValue(cell_(patch[col]));
        row.obj[col] = patch[col];
      });
    },
    appendMany: function (objs) {
      var data = objs.map(function (o) { return header.map(function (h) { return cell_(o[h] === undefined ? '' : o[h]); }); });
      var start = sh.getLastRow() + 1;
      sh.getRange(start, 1, data.length, header.length).setNumberFormat('@').setValues(data);
    },
    remove: function (row) { sh.deleteRow(row.rowIndex); }
  };
}

function readAll_(key) { return table_(key).rows.map(function (r) { return r.obj; }); }

/** 시트 수식 주입 방지: =, +, -, @ 로 시작하는 문자열은 텍스트로 저장 */
function cell_(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function nextId_(t, col, prefix, width) {
  var max = 0;
  t.rows.forEach(function (r) {
    var m = String(r.obj[col]).match(new RegExp('^' + prefix + '(\\d+)$'));
    if (m) max = Math.max(max, Number(m[1]));
  });
  var n = String(max + 1); while (n.length < width) n = '0' + n;
  return prefix + n;
}

// ───────────────────────── 인증 헬퍼 ─────────────────────────
function validatePin_(pin) {
  pin = String(pin || '');
  if (!/^\d{6}$/.test(pin)) fail_('비밀번호는 숫자 6자리여야 합니다.');
  if (/^(\d)\1{5}$/.test(pin)) fail_('같은 숫자만 반복할 수 없습니다.');
  var asc = true, desc = true;
  for (var i = 1; i < 6; i++) {
    if (Number(pin[i]) !== (Number(pin[i - 1]) + 1) % 10) asc = false;
    if (Number(pin[i]) !== (Number(pin[i - 1]) + 9) % 10) desc = false;
  }
  if (asc || desc) fail_('연속된 숫자(예: 123456, 654321)는 사용할 수 없습니다.');
}

function checkLock_(a) {
  var until = num_(a['잠금해제시각']);
  if (until && until > Date.now()) fail_('5회 연속 틀려 잠겼습니다. ' + minutesLeft_(until) + '분 후 다시 시도하세요.');
}

/** 실패 1회 기록. 남은 시도 횟수를 반환 (0이면 방금 잠김) */
function registerFail_(t, row) {
  var until = num_(row.obj['잠금해제시각']);
  var fails = (until && until <= Date.now()) ? 1 : (num_(row.obj['실패횟수']) || 0) + 1;
  if (fails >= MAX_FAILS) {
    t.update(row, { '실패횟수': 0, '잠금해제시각': String(Date.now() + LOCK_MINUTES * 60000) });
    return 0;
  }
  t.update(row, { '실패횟수': fails, '잠금해제시각': '' });
  return MAX_FAILS - fails;
}

function makeHash_(secret, saltHex) {
  return ['v1', HASH_ITER, saltHex, hashHex_(secret, saltHex, HASH_ITER)].join('$');
}

function verifyHash_(secret, stored) {
  var p = String(stored || '').split('$');
  if (p.length !== 4 || p[0] !== 'v1') return false;
  return safeEqual_(hashHex_(secret, p[2], Number(p[1])), p[3]);
}

function hashHex_(secret, saltHex, iter) {
  var pepper = PropertiesService.getScriptProperties().getProperty('PEPPER');
  if (!pepper) fail_('서버 설정이 완료되지 않았습니다. 메뉴에서 ① 시트 만들기를 실행하세요.');
  var key = Utilities.newBlob(pepper).getBytes();
  var h = Utilities.computeHmacSha256Signature(Utilities.newBlob(saltHex + ':' + secret).getBytes(), key);
  for (var i = 1; i < iter; i++) h = Utilities.computeHmacSha256Signature(h, key);
  return toHex_(h);
}

function createSession_(payload) {
  var token = randomHex_(32);
  payload.exp = Date.now() + SESSION_SECONDS * 1000;
  CacheService.getScriptCache().put('s_' + token, JSON.stringify(payload), SESSION_SECONDS);
  return token;
}

function getSession_(token) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  var raw = CacheService.getScriptCache().get('s_' + token);
  if (!raw) return null;
  var s = JSON.parse(raw);
  return s.exp > Date.now() ? s : null;
}

function safeEqual_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ───────────────────────── 공용 유틸 ─────────────────────────
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fail_(msg) { var e = new Error(msg); e.userMessage = msg; throw e; }
function toast_(msg) { try { SpreadsheetApp.getActiveSpreadsheet().toast(msg, '팀 살로몬', 6); } catch (e) { /* 편집기 실행 시 무시 */ } }
function str_(v, max) { return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 200); }
function req_(v, label) { if (!v) fail_(label + '을(를) 입력하세요.'); return v; }
function num_(v) { if (v === '' || v === null || v === undefined) return null; var n = Number(String(v).replace(/,/g, '')); return isNaN(n) ? null : n; }
function nowStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function todayStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function minutesLeft_(until) { return Math.max(1, Math.ceil((until - Date.now()) / 60000)); }

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  var m = String(v || '').match(/^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/);
  if (!m) return '';
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

function reqDate_(v, label) {
  var d = dateStr_(v);
  if (!d || String(v).length > 10) fail_(label + '을(를) YYYY-MM-DD 형식으로 입력하세요.');
  return d;
}

function validTime_(v) {
  var s = String(v || '').trim();
  if (!/^\d{1,3}:[0-5]\d:[0-5]\d$/.test(s)) fail_('기록은 hh:mm:ss 형식으로 입력하세요. (예: 03:12:45)');
  var p = s.split(':'); return ('0' + p[0]).slice(-Math.max(2, p[0].length)) + ':' + p[1] + ':' + p[2];
}

function optRank_(v, label) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return '';
  if (!/^\d{1,5}$/.test(s) || Number(s) < 1) fail_(label + '는 1 이상의 숫자로 입력하세요.');
  return String(Number(s));
}

function randomHex_(bytes) {
  var out = '';
  while (out.length < bytes * 2) out += Utilities.getUuid().replace(/-/g, '');
  return out.slice(0, bytes * 2);
}

function randomCode_(len) {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
  var hex = randomHex_(len * 2), out = '';
  for (var i = 0; i < len; i++) out += chars[parseInt(hex.substr(i * 2, 2), 16) % chars.length];
  return out;
}

function toHex_(bytes) {
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

// ───────────────────────── 샘플 데이터 ─────────────────────────
function insertSampleData() {
  if (table_('athletes').find('선수ID', 'TST01')) { toast_('샘플 데이터가 이미 있습니다.'); return; }
  var y = Number(Utilities.formatDate(new Date(), TZ, 'yyyy'));
  var athletes = table_('athletes');
  // 테스트용 비밀번호: 테스트선수A 482915 / 테스트선수B 730264 / 테스트선수C = 최초 로그인 테스트용(비밀번호 없음)
  athletes.appendMany([
    { '선수ID': 'TST01', '이름': '테스트선수A', '연락처': '010-1234-5678', '주종목': '트레일러닝', '상태': '활성', '등록일': todayStr_(),
      '비밀번호해시': makeHash_('482915', randomHex_(16)), '실패횟수': 0, '비밀번호설정일': nowStr_() },
    { '선수ID': 'TST02', '이름': '테스트선수B', '연락처': '010-2345-6789', '주종목': '로드러닝', '상태': '활성', '등록일': todayStr_(),
      '비밀번호해시': makeHash_('730264', randomHex_(16)), '실패횟수': 0, '비밀번호설정일': nowStr_() },
    { '선수ID': 'TST03', '이름': '테스트선수C', '연락처': '010-3456-7890', '주종목': '트레일·로드', '상태': '활성', '등록일': todayStr_(),
      '실패횟수': 0 }
  ]);
  table_('contracts').appendMany([
    { '계약ID': 'C0001', '선수ID': 'TST01', '계약명': y + ' 앰배서더', '시작일': y + '-01-01', '종료일': y + '-12-31', '지원한도': 3000000 },
    { '계약ID': 'C0002', '선수ID': 'TST01', '계약명': y + ' 대회 출전 보너스', '시작일': y + '-07-01', '종료일': y + '-12-31', '지원한도': 500000 },
    { '계약ID': 'C0003', '선수ID': 'TST02', '계약명': y + ' 로드 앰배서더', '시작일': y + '-01-01', '종료일': y + '-12-31', '지원한도': 1500000 },
    { '계약ID': 'C0004', '선수ID': 'TST03', '계약명': y + ' 신규 선수 지원', '시작일': y + '-03-01', '종료일': (y + 1) + '-02-28', '지원한도': 800000 }
  ]);
  var products = [
    ['L47452300', 'S/LAB ULTRA 3', 'BLACK', '260', 259000, 5], ['L47452300', 'S/LAB ULTRA 3', 'BLACK', '270', 259000, 3],
    ['L47452300', 'S/LAB ULTRA 3', 'BLACK', '280', 259000, 0], ['L47313700', 'SPEEDCROSS 6', 'BLUE', '260', 179000, 8],
    ['L47313700', 'SPEEDCROSS 6', 'BLUE', '270', 179000, 6], ['L47451000', 'AERO GLIDE 2', 'WHITE', '265', 189000, 4],
    ['L47451000', 'AERO GLIDE 2', 'WHITE', '275', 189000, 2], ['LC2178500', 'ADV SKIN 12 SET', 'BLACK', 'M', 229000, 7],
    ['LC2178500', 'ADV SKIN 12 SET', 'BLACK', 'L', 229000, 3], ['LC2012300', 'SENSE AERO SINGLET', 'DEEP BLACK', 'M', 69000, 10],
    ['LC2012300', 'SENSE AERO SINGLET', 'DEEP BLACK', 'L', 69000, 10], ['LC1871500', 'CROSS SEASON 2IN1 SHORTS', 'BLACK', 'M', 99000, 6]
  ];
  table_('products').appendMany(products.map(function (p) {
    return { '품번': p[0], '상품명': p[1], '컬러': p[2], '사이즈': p[3], '정상가': p[4], '재고': p[5] };
  }));
  function o(no, n, dt, aid, name, type, p, qty, st) {
    return { '항목ID': no + '-' + n, '접수번호': no, '접수일시': dt, '신청구분': '팀 살로몬', '소속': '팀 살로몬', '선수ID': aid, '신청자': name,
             '지원구매': type, '상품명': p[1], '품번': p[0], '컬러': p[2], '사이즈': p[3], '수량': qty, '정상가': p[4], '소계': p[4] * qty,
             '상태': st, '수령인': name, '연락처': '010-0000-0000', '주소': '서울시 (샘플 주소)', '우편번호': '00000', '배송방법': '택배' };
  }
  table_('orders').appendMany([
    o('SAL-SAMPLE-01', 1, y + '-03-12 10:20:00', 'TST01', '테스트선수A', '지원', products[0], 2, '수령'),
    o('SAL-SAMPLE-01', 2, y + '-03-12 10:20:00', 'TST01', '테스트선수A', '지원', products[7], 1, '수령'),
    o('SAL-SAMPLE-02', 1, y + '-08-05 14:02:00', 'TST01', '테스트선수A', '지원', products[3], 3, '출고'),
    o('SAL-SAMPLE-02', 2, y + '-08-05 14:02:00', 'TST01', '테스트선수A', '지원', products[9], 5, '출고'),
    o('SAL-SAMPLE-03', 1, y + '-05-20 09:00:00', 'TST02', '테스트선수B', '지원', products[5], 4, '수령'),
    o('SAL-SAMPLE-03', 2, y + '-05-20 09:00:00', 'TST02', '테스트선수B', '지원', products[10], 6, '수령'),
    o('SAL-SAMPLE-04', 1, y + '-11-28 16:40:00', 'TST02', '테스트선수B', '지원', products[6], 3, '요청'),
    o('SAL-SAMPLE-05', 1, y + '-10-02 11:11:00', 'TST02', '테스트선수B', '구매', products[11], 1, '수령'),
    o('SAL-SAMPLE-06', 1, y + '-04-15 13:30:00', 'TST03', '테스트선수C', '지원', products[4], 1, '요청')
  ]);
  table_('results').appendMany([
    { '기록ID': 'RSAMPLE1', '선수ID': 'TST01', '대회명': '샘플 트레일 50K', '일자': y + '-05-11', '종목거리': '트레일 50K', '기록': '05:42:18', '전체순위': '7', '부문순위': '3', '수정일시': nowStr_() },
    { '기록ID': 'RSAMPLE2', '선수ID': 'TST01', '대회명': '샘플 울트라 100K', '일자': y + '-09-21', '종목거리': '트레일 100K', '기록': '13:05:40', '전체순위': '12', '부문순위': '4', '수정일시': nowStr_() },
    { '기록ID': 'RSAMPLE3', '선수ID': 'TST02', '대회명': '샘플 시티 마라톤', '일자': y + '-03-16', '종목거리': '풀코스', '기록': '02:31:09', '전체순위': '45', '부문순위': '9', '수정일시': nowStr_() }
  ]);
  table_('entries').appendMany([
    { '참가ID': 'ESAMPLE1', '선수ID': 'TST01', '대회ID': 'sample-trail-03', '대회명': '[샘플] 겨울 산악 트레일', '일자': (y + 1) + '-03-08', '장소': '대한민국 · 강원 평창', '종목거리': '42K', '참가확정': 'Y', '지원요청메모': '참가비 지원, 스파이크 2켤레', '수정일시': nowStr_() },
    { '참가ID': 'ESAMPLE2', '선수ID': 'TST02', '대회ID': 'sample-road-01', '대회명': '[샘플] 봄 시티 마라톤', '일자': (y + 1) + '-03-15', '장소': '대한민국 · 서울', '종목거리': '풀코스', '참가확정': 'N', '지원요청메모': '', '수정일시': nowStr_() }
  ]);
  toast_('샘플을 넣었습니다. 테스트선수A 482915 / 테스트선수B 730264 / 테스트선수C 최초 로그인. 테스트 후 TST로 시작하는 행을 지우세요.');
}
