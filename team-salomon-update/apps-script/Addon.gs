/**
 * ═══════════════════════════════════════════════════════════════════
 *  TEAM SALOMON 추가 기능 (Addon.gs)
 *  - 기존 Code.gs 는 그대로 두고, Apps Script 에 "새 파일"로 추가합니다.
 *  - 파일 목록에서 Code.gs 보다 아래에 있어야 합니다. (새로 만들면 자동으로 아래에 생깁니다)
 *
 *  들어 있는 기능
 *   1) 신청 구분을 '팀 살로몬' 하나로 제한 (스키협회·인플루언서 신청 차단)
 *   2) 속도 개선: 제품 목록·선수 목록을 서버에 5분 동안 보관 (시트를 고치면 즉시 갱신)
 *   3) 선수 본인의 '요청' 상태 신청 취소 (선수 화면의 [신청 취소] 버튼)
 *   3-1) 발매 전 시즌(27) 제품을 선수 제품 목록에서 숨기고, 신청도 막음
 *   4) 출고요청서 자동 입력: 신청 내역을 정해진 양식의 시트에 5분마다 자동으로 옮겨 적기
 *      + 엑셀(.xlsx) 파일 만들기 (드라이브 폴더 저장 · 메일 발송, 매일 자동 선택)
 *
 *  처음 한 번만: 편집기 위쪽 함수 선택에서 installAddon 을 고르고 [실행] → 권한 허용
 *  그다음: 웹 앱 [배포 관리] → 연필 → 버전 "새 버전" → [배포]  (웹 앱에 반영)
 * ═══════════════════════════════════════════════════════════════════
 */
var ADDON_VERSION = '2026-12-09-a2';
// 발매 전이라 선수에게 숨길 시즌: 품번 맨 앞 S 뒤 두 자리. 발매되면 [] 로 비우고 새 버전 배포
var ADDON_HIDE_SEASONS = ['27'];
var ADDON_CACHE_SECONDS = 300;                       // 제품·선수 목록 보관 시간(초)
var ADDON_CACHE_KEYS = ['ad_products', 'ad_athletes'];
var SRC_SHEET = '출고신청';                          // 신청 내역 탭 (Code.gs 가 만든 탭)
var SET_SHEET = '출고양식설정';                      // 출고요청서 설정 탭
var LOG_SHEET = '출고양식_전송기록';                 // 이미 옮긴 항목 기록 (숨김 탭)

// ───────────────────────── 1) 신청 구분 제한 ─────────────────────────
try { if (typeof ORDER_CATEGORIES !== 'undefined') ORDER_CATEGORIES = ['팀 살로몬']; } catch (e) { /* 상수로 선언된 경우: 아래 submitOrder 검사로 대신 막음 */ }

// ───────────────────────── 2)·3) 웹 앱 요청 보강 ─────────────────────────
(function addonPatchRoutes_() {
  if (typeof ROUTES !== 'object' || !ROUTES) return;           // Code.gs 가 먼저 읽히지 않았으면 아무것도 하지 않음
  addonHideSeasons_();                                       // 숨김을 먼저 걸고 → 그 결과를 보관
  addonCacheRoute_('products', 'ad_products');
  addonCacheRoute_('publicAthletes', 'ad_athletes');
  addonDropAfter_('saveAthlete', ['ad_athletes']);
  addonDropAfter_('submitOrder', ['ad_products']);
  addonGuardCategory_();
  ROUTES.cancelMyOrder = { role: 'athlete', fn: addonCancelMyOrder_ };
})();

function addonCacheRoute_(name, key) {
  var r = ROUTES[name];
  if (!r || r.addonCached) return;
  var orig = r.fn;
  r.fn = function (d, s, t) {
    var hit = addonCacheGet_(key);
    if (hit !== null) return hit;
    var v = orig(d, s, t);
    addonCachePut_(key, v, ADDON_CACHE_SECONDS);
    return v;
  };
  r.addonCached = true;
}

function addonDropAfter_(name, keys) {
  var r = ROUTES[name];
  if (!r || r['addonDrop_' + keys.join()]) return;
  var orig = r.fn;
  r.fn = function (d, s, t) { var v = orig(d, s, t); addonCacheDrop_(keys); return v; };
  r['addonDrop_' + keys.join()] = true;
}

function addonSeason_(code) { var m = String(code || '').trim().match(/^S(\d{2})/i); return m ? m[1] : ''; }
function addonHidden_(code) { return ADDON_HIDE_SEASONS.indexOf(addonSeason_(code)) >= 0; }

/** 발매 전 시즌 제품: 목록에서 빼고, 신청이 들어오면 거절 */
function addonHideSeasons_() {
  var r = ROUTES.products, sub = ROUTES.submitOrder;
  if (r && !r.addonSeason) {
    var orig = r.fn;
    r.fn = function (d, s, t) {
      var list = orig(d, s, t);
      return Array.isArray(list) ? list.filter(function (p) { return !addonHidden_(p && p.code); }) : list;
    };
    r.addonSeason = true;
  }
  if (sub && !sub.addonSeason) {
    var o2 = sub.fn;
    sub.fn = function (d, s, t) {
      (d && Array.isArray(d.items) ? d.items : []).forEach(function (it) {
        if (addonHidden_(it && it.code)) addonFail_('아직 발매 전인 제품은 신청할 수 없습니다: ' + String(it.code).slice(0, 20));
      });
      return o2(d, s, t);
    };
    sub.addonSeason = true;
  }
}

/** 예전 화면(캐시된 옛 페이지)에서 다른 구분으로 신청해도 서버에서 막습니다. */
function addonGuardCategory_() {
  var r = ROUTES.submitOrder;
  if (!r || r.addonGuard) return;
  var orig = r.fn;
  r.fn = function (d, s, t) {
    if (d && d.category && d.category !== '팀 살로몬') addonFail_('팀 살로몬 선수만 신청할 수 있습니다.');
    return orig(d, s, t);
  };
  r.addonGuard = true;
}

function addonFail_(msg) {
  if (typeof fail_ === 'function') fail_(msg);
  var e = new Error(msg); e.userMessage = msg; throw e;
}

/** 큰 값은 나눠서 보관합니다. (항목 하나당 100KB 제한) */
function addonCachePut_(key, value, seconds) {
  try {
    var s = JSON.stringify(value), size = 30000, parts = {}, n = Math.ceil(s.length / size) || 1;
    if (n > 60) return;                                          // 너무 크면 보관하지 않음
    for (var i = 0; i < n; i++) parts[key + '_' + i] = s.substr(i * size, size);
    var c = CacheService.getScriptCache();
    c.putAll(parts, seconds);
    c.put(key + '_n', String(n), seconds);                       // 개수 표시는 마지막에 (반쯤 저장된 값 방지)
  } catch (e) { console.warn('cache put failed: ' + e); }
}

function addonCacheGet_(key) {
  try {
    var c = CacheService.getScriptCache(), n = Number(c.get(key + '_n'));
    if (!n) return null;
    var keys = []; for (var i = 0; i < n; i++) keys.push(key + '_' + i);
    var got = c.getAll(keys), s = '';
    for (var j = 0; j < n; j++) { if (got[keys[j]] === undefined || got[keys[j]] === null) return null; s += got[keys[j]]; }
    return JSON.parse(s);
  } catch (e) { return null; }
}

function addonCacheDrop_(keys) {
  try { CacheService.getScriptCache().removeAll((keys || ADDON_CACHE_KEYS).map(function (k) { return k + '_n'; })); } catch (e) {}
}

/** 시트를 직접 고치면(재고·제품·선수 등) 보관해 둔 목록을 바로 버립니다. (installAddon 이 연결) */
function addonOnEdit(e) {
  var name = e && e.range ? e.range.getSheet().getName() : '';
  if (name === SET_SHEET || name === LOG_SHEET) return;
  addonCacheDrop_();
}

/** 선수 본인 신청 취소: 같은 접수번호의 모든 항목이 '요청' 상태일 때만 */
function addonCancelMyOrder_(d, s) {
  var no = String(d && d.orderNo || '').trim();
  if (!/^SAL-[\w-]{4,30}$/.test(no)) addonFail_('접수번호가 올바르지 않습니다.');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SRC_SHEET);
    var values = sh.getDataRange().getValues(), head = values[0].map(String);
    var cNo = head.indexOf('접수번호'), cAid = head.indexOf('선수ID'), cSt = head.indexOf('상태'), cMemo = head.indexOf('관리자메모');
    if (cNo < 0 || cAid < 0 || cSt < 0) addonFail_('출고신청 탭의 머리글을 확인하세요.');
    var rows = [];
    for (var i = 1; i < values.length; i++) if (String(values[i][cNo]) === no) rows.push(i);
    if (!rows.length) addonFail_('신청 내역을 찾을 수 없습니다.');
    rows.forEach(function (i) {
      if (String(values[i][cAid]) !== String(s.athleteId)) addonFail_('신청 내역을 찾을 수 없습니다.');
      if (String(values[i][cSt]) !== '요청') addonFail_('이미 처리가 시작된 신청은 취소할 수 없습니다. 담당자에게 문의해 주세요.');
    });
    var stamp = '선수 취소 ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
    rows.forEach(function (i) {
      sh.getRange(i + 1, cSt + 1).setValue('취소');
      if (cMemo >= 0) sh.getRange(i + 1, cMemo + 1).setValue([values[i][cMemo], stamp].filter(String).join(' / '));
    });
    return { orderNo: no, count: rows.length };
  } finally { lock.releaseLock(); }
}

// ───────────────────────── 4) 출고요청서 자동 입력 ─────────────────────────
/*
 * 설정 탭(출고양식설정) 구성
 *   위쪽: 항목 | 값        — 대상 파일 주소, 탭 이름, 머리글 행, 전송할 상태 등
 *   아래쪽: 출고요청서 열 머리글 | 가져올 값 | 고정값
 *     · "출고요청서 열 머리글"은 유관부서 양식의 머리글 글자와 똑같이 적습니다.
 *     · "가져올 값"은 목록에서 고릅니다. (출고신청 탭의 머리글 + 특수 값)
 * 양식을 받으면 이 표만 바꾸면 됩니다. 코드는 고치지 않아도 됩니다.
 */
var SPECIAL = {
  '(고정값)': function (row, fixed) { return fixed; },
  '(빈칸)': function () { return ''; },
  '(오늘 날짜)': function () { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'); },
  '(접수일만)': function (row) { return String(row['접수일시'] || '').slice(0, 10); },
  '(주소+우편번호)': function (row) { return (row['우편번호'] ? '(' + row['우편번호'] + ') ' : '') + (row['주소'] || ''); },
  '(컬러/사이즈)': function (row) { return [row['컬러'], row['사이즈']].filter(String).join(' / '); },
  '(순번)': function (row, fixed, ctx) { return ctx.seq; }
};
var TEXT_FIELDS = ['항목ID', '접수번호', '품번', '사이즈', '연락처', '우편번호', '선수ID'];  // 앞자리 0 보존
var SETTINGS = [
  ['대상 파일 주소', '', '비워 두면 처음 실행할 때 "팀 살로몬 출고요청서" 파일을 새로 만들고 주소를 여기 적습니다. 유관부서 파일을 쓰려면 그 구글 시트 주소를 붙여 넣으세요.'],
  ['대상 탭 이름', '출고요청', '출고요청서 파일 안의 탭 이름'],
  ['머리글 행', '1', '양식에서 머리글(열 제목)이 있는 행 번호. 그 아래부터 차례로 채웁니다.'],
  ['전송할 상태', '요청', '이 상태인 신청만 옮깁니다. 여러 개는 쉼표로 (예: 요청,출고). 관리자 확인 후에만 보내려면 "출고"'],
  ['상태 변경 반영', 'Y', 'Y면 옮긴 뒤 상태가 바뀌어도(출고·수령·취소) 출고요청서의 상태 열을 고칩니다.'],
  ['취소 건 표시', 'Y', 'Y면 취소된 줄을 회색·취소선으로 표시합니다.'],
  ['엑셀 저장 폴더', '', '(선택) 엑셀 파일을 넣을 구글 드라이브 폴더 주소'],
  ['엑셀 메일 받는 사람', '', '(선택) 엑셀 파일을 받을 메일 주소. 여러 명은 쉼표로'],
  ['매일 엑셀 만들기', 'N', 'Y면 매일 오전 9시쯤 엑셀 파일을 만들어 폴더 저장·메일 발송'],
  ['마지막 실행', '', '자동으로 적힙니다.']
];
var MAP_START_ROW = SETTINGS.length + 4;            // 매핑 표 머리글 행
var DEFAULT_MAP = [
  ['요청일', '(접수일만)'], ['접수번호', '접수번호'], ['항목ID', '항목ID'], ['선수명', '신청자'], ['지원/구매', '지원구매'],
  ['품번', '품번'], ['상품명', '상품명'], ['컬러', '컬러'], ['사이즈', '사이즈'], ['수량', '수량'], ['정상가', '정상가'], ['금액', '소계'],
  ['수령인', '수령인'], ['연락처', '연락처'], ['우편번호', '우편번호'], ['주소', '주소'], ['배송방법', '배송방법'], ['요청메모', '요청메모'], ['상태', '상태']
];

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function now_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss'); }

/** 설정 탭 만들기 (이미 있으면 그대로 둠) */
function ensureSettingsSheet_() {
  var ss = ss_(), sh = ss.getSheetByName(SET_SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(SET_SHEET);
  sh.getRange(1, 1, 1, 3).setValues([['항목', '값', '설명']]);
  sh.getRange(2, 1, SETTINGS.length, 3).setValues(SETTINGS);
  sh.getRange(MAP_START_ROW - 1, 1).setValue('▼ 출고요청서 양식 — 왼쪽 열 머리글을 유관부서 양식과 똑같이 적고, 가져올 값을 고르세요. 줄을 더하거나 빼도 됩니다.');
  sh.getRange(MAP_START_ROW, 1, 1, 3).setValues([['출고요청서 열 머리글', '가져올 값', '고정값 (가져올 값이 "(고정값)"일 때)']]);
  sh.getRange(MAP_START_ROW + 1, 1, DEFAULT_MAP.length, 2).setValues(DEFAULT_MAP);
  [1, MAP_START_ROW].forEach(function (r) { sh.getRange(r, 1, 1, 3).setFontWeight('bold').setBackground('#111111').setFontColor('#ffffff'); });
  sh.getRange(2, 2, SETTINGS.length, 1).setNumberFormat('@');
  sh.setColumnWidth(1, 190); sh.setColumnWidth(2, 260); sh.setColumnWidth(3, 520);
  sh.setFrozenRows(1);
  refreshSourceDropdown_(sh);
  return sh;
}

/** "가져올 값" 칸에 고를 수 있는 목록 (출고신청 머리글 + 특수 값) */
function refreshSourceDropdown_(sh) {
  sh = sh || ss_().getSheetByName(SET_SHEET);
  var src = ss_().getSheetByName(SRC_SHEET);
  var heads = src ? src.getRange(1, 1, 1, Math.max(src.getLastColumn(), 1)).getValues()[0].map(String).filter(String) : [];
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(heads.concat(Object.keys(SPECIAL)), true).setAllowInvalid(false).build();
  sh.getRange(MAP_START_ROW + 1, 2, 60, 1).setDataValidation(rule);
}

function readSettings_() {
  var sh = ensureSettingsSheet_();
  var vals = sh.getRange(2, 1, SETTINGS.length, 2).getValues(), cfg = {};
  vals.forEach(function (r) { cfg[String(r[0]).trim()] = String(r[1]).trim(); });
  var map = sh.getRange(MAP_START_ROW + 1, 1, 60, 3).getValues()
    .filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); })
    .map(function (r) { return { head: String(r[0]).trim(), src: String(r[1]).trim(), fixed: r[2] }; });
  return {
    url: cfg['대상 파일 주소'], tab: cfg['대상 탭 이름'] || '출고요청', headRow: Math.max(1, parseInt(cfg['머리글 행'], 10) || 1),
    statuses: (cfg['전송할 상태'] || '요청').split(/[,，\s]+/).filter(String),
    syncStatus: /^y/i.test(cfg['상태 변경 반영']), strike: /^y/i.test(cfg['취소 건 표시']),
    folder: cfg['엑셀 저장 폴더'], mailTo: cfg['엑셀 메일 받는 사람'], daily: /^y/i.test(cfg['매일 엑셀 만들기']),
    map: map, sheet: sh
  };
}
function setSetting_(sh, name, value) {
  var row = SETTINGS.map(function (s) { return s[0]; }).indexOf(name);
  if (row >= 0) sh.getRange(row + 2, 2).setValue(value);
}

/** 출고요청서 파일·탭 열기 (없으면 만들기) */
function openTarget_(cfg) {
  var file;
  if (cfg.url) file = SpreadsheetApp.openByUrl(cfg.url);
  else {
    file = SpreadsheetApp.create('팀 살로몬 출고요청서');
    setSetting_(cfg.sheet, '대상 파일 주소', file.getUrl());
    cfg.url = file.getUrl();
  }
  var sh = file.getSheetByName(cfg.tab);
  if (!sh) {
    var first = file.getSheets()[0];
    sh = first.getLastRow() === 0 && file.getSheets().length === 1 ? first.setName(cfg.tab) : file.insertSheet(cfg.tab);
  }
  if (sh.getLastRow() < cfg.headRow) {                     // 빈 탭이면 매핑 표대로 머리글을 만들어 둠
    sh.getRange(cfg.headRow, 1, 1, cfg.map.length).setValues([cfg.map.map(function (m) { return m.head; })])
      .setFontWeight('bold').setBackground('#f1f1f1');
    sh.setFrozenRows(cfg.headRow);
  }
  return { file: file, sheet: sh };
}

function readSource_() {
  var sh = ss_().getSheetByName(SRC_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getDataRange().getDisplayValues(), head = values[0].map(function (h) { return String(h).trim(); });
  return values.slice(1).map(function (r) {
    var o = {}; head.forEach(function (h, i) { if (h) o[h] = r[i]; }); return o;
  }).filter(function (o) { return o['항목ID']; });
}

function logSheet_() {
  var ss = ss_(), sh = ss.getSheetByName(LOG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(LOG_SHEET);
    sh.getRange(1, 1, 1, 4).setValues([['항목ID', '전송일시', '마지막상태', '대상']]);
    sh.getRange('A:A').setNumberFormat('@');
    sh.hideSheet();
  }
  return sh;
}
/** 대상(파일+탭)별로 기록합니다. 출고요청서를 다른 파일로 바꾸면 '전송할 상태'인 신청을 새 파일에 다시 옮깁니다. */
function readLog_(sh, target) {
  var map = {};
  if (sh.getLastRow() < 2) return map;
  sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().forEach(function (r, i) {
    if (r[0] && String(r[3]) === target) map[String(r[0])] = { row: i + 2, status: String(r[2]) };
  });
  return map;
}
function targetKey_(cfg) { return ((cfg.url.match(/\/d\/([-\w]+)/) || [])[1] || cfg.url) + '|' + cfg.tab; }

/**
 * 새 신청 → 출고요청서로 옮기기 (5분마다 자동, 메뉴에서 바로 실행도 가능)
 * 이미 옮긴 항목은 다시 옮기지 않습니다. 상태가 바뀐 항목은 상태 열만 고칩니다.
 */
function syncShipping() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return '다른 작업이 진행 중입니다. 잠시 후 다시 시도하세요.';
  var cfg;
  try {
    cfg = readSettings_();
    if (!cfg.map.length) throw new Error('설정 탭의 양식 표가 비어 있습니다.');
    var src = readSource_(), lsh = logSheet_();
    if (!cfg.url) openTarget_(cfg);                                                   // 처음이면 출고요청서 파일부터 만듦
    var tkey = targetKey_(cfg), log = readLog_(lsh, tkey);
    var fresh = src.filter(function (o) { return !log[o['항목ID']] && cfg.statuses.indexOf(o['상태']) >= 0; });
    var changed = cfg.syncStatus ? src.filter(function (o) { return log[o['항목ID']] && log[o['항목ID']].status !== o['상태']; }) : [];
    if (!fresh.length && !changed.length) return note_(cfg, '변경 없음');   // 대상 파일을 열지 않고 끝냄 (빠름)

    var t = openTarget_(cfg), sh = t.sheet;
    var width = Math.max(sh.getLastColumn(), 1);
    var heads = sh.getRange(cfg.headRow, 1, 1, width).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    var cols = [], missing = [];
    cfg.map.forEach(function (m) {
      var c = heads.indexOf(m.head);
      if (c < 0) missing.push(m.head); else cols.push({ c: c, m: m });
    });
    if (missing.length) throw new Error('출고요청서에 이 열이 없습니다: ' + missing.join(', ') + ' — 설정 탭의 머리글 글자를 양식과 똑같이 맞춰 주세요.');
    var keyCol = cols.filter(function (x) { return x.m.src === '항목ID'; })[0];
    var stCol = cols.filter(function (x) { return x.m.src === '상태'; })[0];
    var start = Math.max(lastDataRow_(sh, cols.map(function (x) { return x.c; })), cfg.headRow) + 1;

    // 새 줄 추가 (한 번에 쓰기)
    if (fresh.length) {
      var rows = fresh.map(function (o, i) {
        var line = []; for (var k = 0; k < width; k++) line.push('');
        var ctx = { seq: start - cfg.headRow + i };
        cols.forEach(function (x) {
          var f = SPECIAL[x.m.src];
          line[x.c] = f ? f(o, x.m.fixed, ctx) : (o[x.m.src] === undefined ? '' : o[x.m.src]);
          if (!f && TEXT_FIELDS.indexOf(x.m.src) < 0 && /^-?[\d,]+(\.\d+)?$/.test(String(line[x.c]))) line[x.c] = Number(String(line[x.c]).replace(/,/g, ''));
        });
        return line;
      });
      cols.forEach(function (x) { if (TEXT_FIELDS.indexOf(x.m.src) >= 0) sh.getRange(start, x.c + 1, rows.length, 1).setNumberFormat('@'); });
      sh.getRange(start, 1, rows.length, width).setValues(rows);
      var stamp = now_();
      lsh.getRange(lsh.getLastRow() + 1, 1, fresh.length, 4).setValues(fresh.map(function (o) { return [o['항목ID'], stamp, o['상태'], tkey]; }));
      if (cfg.strike) fresh.forEach(function (o, i) { if (o['상태'] === '취소') markCancel_(sh, start + i, width, true); });
    }

    // 상태 바뀐 항목 고치기 (항목ID 열로 줄을 찾음)
    var fixedN = 0;
    if (changed.length && keyCol) {
      var last = sh.getLastRow();
      var keys = last > cfg.headRow ? sh.getRange(cfg.headRow + 1, keyCol.c + 1, last - cfg.headRow, 1).getDisplayValues().map(function (r) { return String(r[0]); }) : [];
      changed.forEach(function (o) {
        var at = keys.indexOf(o['항목ID']);
        if (at >= 0) {
          var r = cfg.headRow + 1 + at;
          if (stCol) sh.getRange(r, stCol.c + 1).setValue(o['상태']);
          if (cfg.strike) markCancel_(sh, r, width, o['상태'] === '취소');
          fixedN++;
        }
        lsh.getRange(log[o['항목ID']].row, 3).setValue(o['상태']);
      });
    }
    return note_(cfg, '새 항목 ' + fresh.length + '건 추가' + (changed.length ? ', 상태 변경 ' + fixedN + '건 반영' : ''));
  } catch (e) {
    if (cfg) note_(cfg, '⚠ ' + e.message);
    throw e;
  } finally { lock.releaseLock(); }
}

function lastDataRow_(sh, cols) {
  var last = sh.getLastRow();
  if (last < 1) return 0;
  var vals = sh.getRange(1, 1, last, Math.max.apply(null, cols) + 1).getDisplayValues();
  for (var r = vals.length - 1; r >= 0; r--) if (cols.some(function (c) { return String(vals[r][c]).trim(); })) return r + 1;
  return 0;
}
function markCancel_(sh, row, width, on) {
  sh.getRange(row, 1, 1, width).setFontColor(on ? '#9a9a9a' : null).setFontLine(on ? 'line-through' : 'none');
}
function note_(cfg, msg) { setSetting_(cfg.sheet, '마지막 실행', now_() + ' · ' + msg); return msg; }

/** 출고요청서를 엑셀(.xlsx)로 저장하고, 설정에 따라 폴더 저장·메일 발송 */
function makeShippingXlsx() {
  var cfg = readSettings_();
  if (!cfg.url) { syncShipping(); cfg = readSettings_(); }
  var file = SpreadsheetApp.openByUrl(cfg.url);
  var name = '출고요청서_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd_HHmm') + '.xlsx';
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + file.getId() + '/export?format=xlsx', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('엑셀 변환 실패 (HTTP ' + res.getResponseCode() + ')');
  var blob = res.getBlob().setName(name), done = [];
  if (cfg.folder) {
    var id = (cfg.folder.match(/[-\w]{25,}/) || [])[0];
    if (!id) throw new Error('엑셀 저장 폴더 주소를 확인하세요.');
    DriveApp.getFolderById(id).createFile(blob); done.push('폴더 저장');
  }
  if (cfg.mailTo) {
    MailApp.sendEmail({ to: cfg.mailTo, subject: '[팀 살로몬] ' + name.replace('.xlsx', ''),
      body: '팀 살로몬 출고요청서를 첨부합니다.\n구글 시트에서 보기: ' + cfg.url, attachments: [blob] });
    done.push('메일 발송');
  }
  if (!done.length) { DriveApp.createFile(blob); done.push('내 드라이브에 저장'); }
  note_(cfg, '엑셀 ' + name + ' · ' + done.join(', '));
  return name + ' — ' + done.join(', ');
}

/** 매일 자동 (설정의 "매일 엑셀 만들기"가 Y일 때만 실제로 만듭니다) */
function dailyShippingXlsx() { if (readSettings_().daily) makeShippingXlsx(); }

// ───────────────────────── 설치 · 메뉴 · 점검 ─────────────────────────
/** 처음 한 번 실행: 설정 탭, 자동 실행(5분마다 전송·매일 엑셀·메뉴·캐시 갱신) 연결 */
function installAddon() {
  var ss = ss_();
  ensureSettingsSheet_();
  logSheet_();
  var mine = ['addonMenu', 'addonOnEdit', 'syncShipping', 'dailyShippingXlsx'];
  ScriptApp.getProjectTriggers().forEach(function (t) { if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('addonMenu').forSpreadsheet(ss).onOpen().create();
  ScriptApp.newTrigger('addonOnEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('syncShipping').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('dailyShippingXlsx').timeBased().everyDays(1).atHour(9).inTimezone('Asia/Seoul').create();
  var msg = '설치 완료 (' + ADDON_VERSION + ')\n· 출고요청서: ' + syncShipping() + '\n· 설정은 [' + SET_SHEET + '] 탭에서 바꿀 수 있습니다.\n· 시트를 새로고침하면 [출고요청서] 메뉴가 생깁니다.';
  addonAlert_(msg);
  return msg;
}

function addonMenu() {
  SpreadsheetApp.getUi().createMenu('출고요청서')
    .addItem('지금 옮겨 적기', 'menuSync')
    .addItem('엑셀 파일 만들기', 'menuXlsx')
    .addItem('출고요청서 열기', 'menuOpenTarget')
    .addSeparator()
    .addItem('양식 목록 새로고침 (출고신청 머리글)', 'menuRefreshDropdown')
    .addItem('제품·선수 목록 즉시 갱신', 'menuClearCache')
    .addItem('추가 기능 점검', 'checkAddon')
    .addToUi();
}
function menuSync() { try { addonAlert_(syncShipping()); } catch (e) { addonAlert_('⚠ ' + e.message); } }
function menuXlsx() { try { addonAlert_(makeShippingXlsx()); } catch (e) { addonAlert_('⚠ ' + e.message); } }
function menuRefreshDropdown() { refreshSourceDropdown_(); addonAlert_('가져올 값 목록을 새로 만들었습니다.'); }
function menuClearCache() { addonCacheDrop_(); addonAlert_('제품·선수 목록을 새로 읽도록 했습니다. 웹사이트에 바로 반영됩니다.'); }
function menuOpenTarget() {
  var cfg = readSettings_();
  if (!cfg.url) { addonAlert_('아직 출고요청서가 없습니다. [지금 옮겨 적기]를 먼저 실행하세요.'); return; }
  var html = HtmlService.createHtmlOutput('<p style="font-family:sans-serif"><a href="' + cfg.url.replace(/"/g, '') + '" target="_blank">출고요청서 열기 ↗</a></p>').setWidth(260).setHeight(80);
  SpreadsheetApp.getUi().showModelessDialog(html, '출고요청서');
}

/** 추가 기능이 제대로 붙었는지 확인 */
function checkAddon() {
  var lines = ['추가 기능 ' + ADDON_VERSION];
  var ok = typeof ROUTES === 'object' && ROUTES;
  lines.push(ok ? '✓ Code.gs 연결됨' : '✗ Code.gs 를 찾지 못했습니다. 파일 목록에서 Addon.gs 가 Code.gs 아래에 있는지 확인하세요.');
  if (ok) {
    lines.push((ROUTES.products && ROUTES.products.addonCached ? '✓' : '✗') + ' 제품 목록 빠르게 불러오기');
    lines.push((ROUTES.publicAthletes && ROUTES.publicAthletes.addonCached ? '✓' : '✗') + ' 선수 목록 빠르게 불러오기');
    lines.push((ROUTES.cancelMyOrder ? '✓' : '✗') + ' 선수 신청 취소');
    lines.push((ROUTES.products && ROUTES.products.addonSeason ? '✓' : '✗') + ' 발매 전 시즌 숨김 (' + (ADDON_HIDE_SEASONS.join(', ') || '없음') + ')');
    lines.push((ROUTES.submitOrder && ROUTES.submitOrder.addonGuard ? '✓' : '✗') + ' 팀 살로몬 외 신청 차단');
  }
  var trig = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  lines.push((trig.indexOf('syncShipping') >= 0 ? '✓' : '✗') + ' 5분마다 출고요청서 자동 입력' + (trig.indexOf('syncShipping') >= 0 ? '' : ' → installAddon 을 실행하세요'));
  var cfg = readSettings_();
  lines.push('· 출고요청서: ' + (cfg.url || '아직 없음'));
  lines.push('· 마지막 실행: ' + (cfg.sheet.getRange(SETTINGS.length + 1, 2).getDisplayValue() || '—'));
  lines.push('※ 웹사이트에 반영하려면 [배포 관리 → 새 버전 배포]가 필요합니다.');
  addonAlert_(lines.join('\n'));
  return lines.join('\n');
}

function addonAlert_(msg) {
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { console.log(msg); }   // 편집기에서 실행하면 실행 로그에 표시
}
