// 백엔드 API 단위 검증: 권한 분리, 잠금, 비밀번호 규칙, 수식 주입, 사용액 계산
const { call, env } = require('./server.js');
const api = (action, data, token) => JSON.parse(call(JSON.stringify({ action, data, token })));
let pass = 0, failN = 0;
function ok(cond, msg, extra) { if (cond) { pass++; } else { failN++; console.log('FAIL:', msg, extra !== undefined ? JSON.stringify(extra) : ''); } }

// 공개 목록에는 연락처 등 민감정보가 없어야 함
const pub = api('publicAthletes');
ok(pub.ok && pub.data.length === 28, 'public list = 25 roster + 3 test', pub.data.length);
ok(pub.data.find((a) => a.name === '테라다 미나').id === 'TS009', 'roster ids assigned');
ok(!JSON.stringify(pub.data).includes('010-'), 'public list has no phone');

// 로그인
const kim = api('login', { name: '테스트선수A', pin: '482915' });
ok(kim.ok && kim.data.token, 'kim login', kim);
const park = api('login', { name: '테스트 선수B', pin: '730264' });
ok(park.ok, 'park login');

// 본인 데이터만
const me = api('me', {}, kim.data.token);
ok(me.ok && me.data.profile.id === 'TST01', 'me profile');
const meStr = JSON.stringify(me.data);
ok(!meStr.includes('TST02') && !meStr.includes('테스트선수B'), 'kim sees no park data');
ok(me.data.orders.length === 4, 'kim orders 4', me.data.orders.length);
// 사용액: 2*259000 + 229000 + 3*179000 + 5*69000 = 518000+229000+537000+345000 = 1,629,000 (앰배서더 전체 기간)
const amb = me.data.contracts.find((c) => c.id === 'C0001');
ok(amb.used === 1629000 && amb.remaining === 3000000 - 1629000, 'usage calc C0001', amb);
// 보너스 계약(7/1~12/31): 8월 주문만 = 537000+345000 = 882000 → 176% 초과
const bonus = me.data.contracts.find((c) => c.id === 'C0002');
ok(bonus.used === 882000 && bonus.rate > 1, 'usage calc C0002', bonus);
// 박도로: 구매 주문 제외 → 4*189000 + 6*69000 + 3*189000 = 756000+414000+567000 = 1,737,000 (> 1,500,000)
const pme = api('me', {}, park.data.token);
ok(pme.data.contracts[0].used === 1737000, 'purchase excluded', pme.data.contracts[0]);

// 다른 선수 기록 수정/삭제 시도 → 거부
const parkRes = api('saveResult', { name: '테스트', date: '2026-10-10', distance: '10K', time: '00:40:00' }, park.data.token);
ok(parkRes.ok, 'park saves result');
const hijack = api('saveResult', { id: parkRes.data.id, name: '해킹', date: '2026-10-10', distance: '10K', time: '00:40:00' }, kim.data.token);
ok(!hijack.ok, 'kim cannot edit park result');
ok(!api('deleteResult', { id: parkRes.data.id }, kim.data.token).ok, 'kim cannot delete park result');
// 클라이언트가 athleteId를 보내도 무시
const spoof = api('saveEntry', { athleteId: 'TST02', name: '스푸핑', date: '2027-01-01', distance: '10K' }, kim.data.token);
const rows = env.sheets['참가예정']._data();
ok(rows.find((r) => r[0] === spoof.data.id)[1] === 'TST01', 'athleteId from session only');

// 선수 토큰으로 관리자 API → 거부
ok(!api('adminData', {}, kim.data.token).ok, 'athlete cannot call admin');
ok(!api('me', {}, 'f'.repeat(64)).ok, 'fake token rejected');

// 수식 주입 방지
api('saveResult', { name: '=HYPERLINK("http://x")', date: '2026-10-11', distance: '10K', time: '00:41:00' }, kim.data.token);
// (모의 시트는 접두어 ' 를 벗겨내므로 저장값은 원문, 실제 시트에서는 텍스트로 저장됨) — cell_ 함수 직접 확인
ok(env.ctx.cell_('=1+1') === "'=1+1", 'formula escaped');

// 입력 검증
ok(!api('saveResult', { name: 'x', date: '2026-10-11', distance: '10K', time: '1:2:3' }, kim.data.token).ok, 'bad time rejected');
ok(!api('saveResult', { name: '', date: '2026-10-11', distance: '10K', time: '01:02:03' }, kim.data.token).ok, 'required name');

// 이름 확인 / 최초 설정
ok(!api('loginCheck', { name: '없는사람' }).ok, 'unknown name rejected');
ok(api('loginCheck', { name: '테라다미나' }).data.needsSetup === true, 'name match ignores spaces');
ok(api('loginCheck', { name: '테스트선수A' }).data.needsSetup === false, 'existing pw');
ok(!api('setupPassword', { name: '테스트선수C', pin: '111111' }).ok, 'repeat pin');
ok(!api('setupPassword', { name: '테스트선수C', pin: '123456' }).ok, 'seq pin');
ok(!api('setupPassword', { name: '테스트선수C', pin: '987654' }).ok, 'desc seq pin');
ok(!api('setupPassword', { name: '테스트선수C', pin: '12a456' }).ok, 'non-digit');
ok(!api('login', { name: '테스트선수C', pin: '590417' }).ok, 'login before setup rejected');
const lee = api('setupPassword', { name: '테스트선수C', pin: '590417' });
ok(lee.ok, 'setup ok', lee);
ok(!api('setupPassword', { name: '테스트선수C', pin: '590418' }).ok, 'cannot re-setup (only owner key)');
ok(!api('setupPassword', { name: '테스트선수A', pin: '590418' }).ok, 'cannot overwrite other pw');
// 같은 번호라도 다른 선수에게는 안 열림
ok(api('setupPassword', { name: '김다슬', pin: '590417' }).ok, 'other athlete may choose same digits');
ok(!api('login', { name: '테스트선수A', pin: '590417' }).ok, 'pin is per-athlete key');
// 해시만 저장
const leeRow = env.sheets['선수']._data().find((r) => r[0] === 'TST03');
ok(!leeRow.join('|').includes('590417') && /^v1\$1000\$[0-9a-f]{32}\$[0-9a-f]{64}$/.test(leeRow[7]), 'hash stored', leeRow[7]);

// 5회 실패 잠금
let last;
for (let i = 0; i < 5; i++) last = api('login', { name: '테스트선수C', pin: '000001' });
ok(/잠겼/.test(last.error), 'locked after 5', last);
ok(/잠겼/.test(api('login', { name: '테스트선수C', pin: '590417' }).error), 'correct pin rejected while locked');

// 시트에 이름만 적어 추가 → 자동 등록
env.sheets['선수']._data().push(['', '신규선수', '', '', '', '', '', '', '', '', '']);
const chk = api('loginCheck', { name: '신규선수' });
ok(chk.ok && chk.data.needsSetup, 'name-only row usable', chk);
ok(env.sheets['선수']._data().find((r) => r[1] === '신규선수')[0] === 'TS026', 'auto id TS026');

// 관리자
ok(!api('adminLogin', { password: 'nope' }).ok, 'admin wrong');
const adm = api('adminLogin', { password: 'salomon2027' });
ok(adm.ok, 'admin login');
const ad = api('adminData', {}, adm.data.token);
ok(ad.ok && ad.data.athletes.length === 29 && !JSON.stringify(ad.data).includes('v1$'), 'admin data without hashes', ad.data && ad.data.athletes.length);
ok(ad.data.athletes.find((a) => a.id === 'TST03').locked === true, 'admin sees lock');
// 초기화 → 잠금 해제, 다시 최초 설정
ok(api('resetPassword', { athleteId: 'TST03' }, adm.data.token).ok, 'reset');
ok(api('loginCheck', { name: '테스트선수C' }).data.needsSetup, 'needs setup after reset');
ok(api('setupPassword', { name: '테스트선수C', pin: '284619' }).ok, 'setup after reset');
// 새 선수 + 계약, 동명이인 차단
const na = api('saveAthlete', { name: '최신인', phone: '010-9999-0000', discipline: '로드러닝' }, adm.data.token);
ok(na.ok && na.data.id === 'TS027', 'new athlete', na);
ok(!api('saveAthlete', { name: '최 신인' }, adm.data.token).ok, 'duplicate name blocked');
ok(api('saveContract', { athleteId: 'TS027', name: '2027 신규', start: '2027-01-01', end: '2027-12-31', limit: 1000000 }, adm.data.token).ok, 'new contract');
ok(!api('saveContract', { athleteId: 'TS027', name: 'x', start: '2027-05-01', end: '2027-01-01', limit: 1 }, adm.data.token).ok, 'end before start');
// 주문 제출
const sub = api('submitOrder', { category: '팀 살로몬', athleteId: 'TST02', supportType: '지원', items: [{ code: 'L47313700', color: 'BLUE', size: '260', qty: 2 }],
  shipping: { recipient: '박도로', phone: '010-2345-6789', method: '택배', address: '서울', zip: '04524' } });
ok(sub.ok && /^SAL-\d{6}-[A-Z2-9]{4}$/.test(sub.data.orderNo), 'submit order', sub);
ok(!api('submitOrder', { category: '팀 살로몬', athleteId: 'TST02', items: [{ code: 'L47452300', color: 'BLACK', size: '280', qty: 1 }],
  shipping: { recipient: 'a', phone: '010-2345-6789', method: '방문수령' } }).ok, 'out of stock rejected');
ok(!api('submitOrder', { category: '팀 살로몬', athleteId: 'TS999', items: [{ code: 'L47313700', color: 'BLUE', size: '260', qty: 1 }],
  shipping: { recipient: 'a', phone: '010-2345-6789', method: '방문수령' } }).ok, 'unknown athlete rejected');
// 로그인한 선수는 세션 ID 우선
const sub2 = api('submitOrder', { category: '팀 살로몬', athleteId: 'TST02', items: [{ code: 'LC2012300', color: 'DEEP BLACK', size: 'M', qty: 1 }],
  shipping: { recipient: '김', phone: '010-1234-5678', method: '방문수령' } }, kim.data.token);
ok(env.sheets['출고신청']._data().find((r) => r[1] === sub2.data.orderNo)[5] === 'TST01', 'order uses session athlete');
// 상태 변경
const item = sub.data.orderNo + '-1';
ok(api('setOrderStatus', { itemId: item, status: '출고' }, adm.data.token).ok, 'status change');
ok(!api('setOrderStatus', { itemId: item, status: '출고' }, kim.data.token).ok, 'athlete cannot change status');
// 로그아웃 후 토큰 무효
api('logout', {}, kim.data.token);
ok(!api('me', {}, kim.data.token).ok, 'token invalid after logout');

console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
