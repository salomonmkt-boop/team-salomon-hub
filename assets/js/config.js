// 배포 후 Apps Script 웹 앱 URL을 여기에 붙여 넣으세요. (…/exec 로 끝나는 주소)
window.APP_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbxlxlQ-eIv9YLlXsPSuiyxOQatV6MrEDNXUQuxUZPgwyWvIilqV6436_Q_UmVwiMUwJ6g/exec',
  RACES_URL: 'data/races.json',
  // 한글 제품명 사전 (출고계획서에서 만든 품번·영문명 ↔ 한글명 대조표)
  PRODUCT_NAMES_URL: 'data/product-names.json',
  // 아직 발매 전이라 선수에게 숨길 시즌 (품번 맨 앞 S 뒤 두 자리). 예: ['27'] → S27…로 시작하는 제품 숨김
  //  발매되면 []로 비우세요. 서버(Addon.gs의 ADDON_HIDE_SEASONS)도 같이 바꿔야 신청이 가능해집니다.
  HIDE_SEASONS: ['27'],
  // (선택) 출고요청서 구글 시트 주소. 넣으면 관리자 화면에 [출고요청서 열기] 버튼이 생깁니다.
  SHIPPING_SHEET_URL: ''
};
