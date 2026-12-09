/* 제품 검색: 한글 입력 → 영문 제품명 매칭 + 추천 순위
 * - KO_DICT: 한글 검색어 → 영문 제품명 단어. 자주 쓰는 살로몬 모델명·품목·색상을 담았습니다.
 *   새 단어는 여기에 한 줄 추가하거나, 스프레드시트 [한글검색어] 탭에 제품별로 적으면 됩니다.
 */
(function () {
  'use strict';
  var KO_DICT = {
    // 모델명 (러닝·트레일)
    '스피드크로스': 'SPEEDCROSS', '스크': 'SPEEDCROSS', '에스랩': 'S/LAB', '슬랩': 'S/LAB', '에스 랩': 'S/LAB',
    '울트라': 'ULTRA', '글라이드': 'GLIDE', '에어로': 'AERO', '센스': 'SENSE', '라이드': 'RIDE', '펄사': 'PULSAR', '펄사르': 'PULSAR',
    '제네시스': 'GENESIS', '썬더크로스': 'THUNDERCROSS', '선더크로스': 'THUNDERCROSS', '알파크로스': 'ALPHACROSS',
    '슈퍼크로스': 'SUPERCROSS', '와일드크로스': 'WILDCROSS', '엑스울트라': 'X ULTRA', '엑스티식스': 'XT-6', '엑스티6': 'XT-6',
    '엑스티': 'XT', '엑스에이': 'XA', '프로': 'PRO', '판타즘': 'PHANTASM', '팬텀즘': 'PHANTASM', '프리딕트': 'PREDICT',
    '하이펄스': 'HYPULSE', '크로스시즌': 'CROSS SEASON', '크로스': 'CROSS', '시즌': 'SEASON', '트레일': 'TRAIL', '로드': 'ROAD', '러닝': 'RUN', '런': 'RUN', '고어텍스': 'GORE-TEX', '고텍': 'GTX', '아웃라인': 'OUTLINE',
    '아웃펄스': 'OUTPULSE', '엘리베이트': 'ELEVATE', '익스플로어': 'EXPLORE', '브리즈': 'BREEZE', '테크': 'TECH',
    '어드밴스드스킨': 'ADV SKIN', '어드밴스스킨': 'ADV SKIN', '어드벤스스킨': 'ADV SKIN', '어드밴스드': 'ADV', '스킨': 'SKIN',
    '액티브스킨': 'ACTIVE SKIN', '액티브': 'ACTIVE', '보나티': 'BONATTI', '아질': 'AGILE', '아자일': 'AGILE',
    // 스키·기타 모델
    '레드스터': 'REDSTER', '시프트': 'SHIFT', '스탠스': 'STANCE', '호크스': 'HAWX', '혹스': 'HAWX', '매그나': 'MAGNA',
    '아이콘': 'ICON', '드라이버': 'DRIVER', '클라우드': 'CLOUD', '사이트': 'SIGHT', '스테레오': 'STEREO', '포토': 'PHOTO',
    '바이저': 'VISOR', '주니어': 'JR', '마운틴': 'MTN', '헬멧': 'HELMET', '고글': 'GOGGLE', '부츠': 'BOOT',
    // 품목
    '베스트': 'VEST', '조끼': 'VEST', '세트': 'SET', '플라스크': 'FLASK', '물통': 'FLASK', '소프트플라스크': 'SOFT FLASK',
    '벨트': 'BELT', '폴': 'POLE', '스틱': 'POLE', '캡': 'CAP', '모자': 'CAP', '햇': 'HAT', '비니': 'BEANIE', '헤드밴드': 'HEADBAND',
    '양말': 'SOCK', '삭스': 'SOCK', '쇼츠': 'SHORT', '반바지': 'SHORT', '타이즈': 'TIGHT', '타이츠': 'TIGHT', '레깅스': 'TIGHT',
    '티셔츠': 'TEE', '반팔': 'TEE', '긴팔': 'LS', '싱글렛': 'SINGLET', '나시': 'SINGLET', '민소매': 'SINGLET',
    '자켓': 'JACKET', '재킷': 'JACKET', '후디': 'HOOD', '후드': 'HOOD', '팬츠': 'PANT', '바지': 'PANT', '장갑': 'GLOVE', '글러브': 'GLOVE',
    '가방': 'BAG', '백팩': 'PACK', '팩': 'PACK', '슈즈': 'SHOE',
    // 색상
    '블랙': 'BLACK', '검정': 'BLACK', '검은': 'BLACK', '화이트': 'WHITE', '흰': 'WHITE', '하양': 'WHITE', '레드': 'RED', '빨강': 'RED',
    '블루': 'BLUE', '파랑': 'BLUE', '그린': 'GREEN', '초록': 'GREEN', '그레이': 'GREY', '회색': 'GREY', '네이비': 'NAVY', '남색': 'NAVY',
    '오렌지': 'ORANGE', '주황': 'ORANGE', '옐로우': 'YELLOW', '노랑': 'YELLOW', '핑크': 'PINK', '퍼플': 'PURPLE', '보라': 'PURPLE',
    '베이지': 'BEIGE', '브라운': 'BROWN', '갈색': 'BROWN', '실버': 'SILVER', '골드': 'GOLD', '카키': 'KHAKI', '올리브': 'OLIVE',
    '민트': 'MINT', '아이보리': 'IVORY', '어소트': 'ASSORTMENT'
  };
  var KO_KEYS = Object.keys(KO_DICT).sort(function (a, b) { return b.length - a.length; }); // 긴 단어부터

  function compact(s) { return String(s === undefined || s === null ? '' : s).toUpperCase().replace(/[\s\/\-_.()]+/g, ''); }

  /** 검색어를 토큰으로: 한글 사전 단어는 영문으로 바꾸고, 남은 한글은 그대로(별칭 검색용) */
  function tokenize(q) {
    var s = ' ' + String(q || '').trim() + ' ';
    var tokens = [];
    KO_KEYS.forEach(function (k) {
      if (s.indexOf(k) >= 0) { tokens.push({ en: KO_DICT[k], ko: k }); s = s.split(k).join(' '); }
    });
    s.split(/\s+/).filter(Boolean).forEach(function (t) { tokens.push({ raw: t }); });
    return tokens;
  }

  /**
   * products: [{code,name,color,size,price,stock,alias}] → 제품(품번+상품명) 단위로 묶어 순위대로 반환
   */
  function search(products, q, limit) {
    var tokens = tokenize(q);
    if (!tokens.length) return [];
    var groups = {}, order = [];
    products.forEach(function (p) {
      var k = p.code + '|' + p.name;
      if (!groups[k]) { groups[k] = { code: p.code, name: p.name, alias: p.alias || '', img: p.img || '', colors: [], price: p.price, items: [] }; order.push(k); }
      var g = groups[k];
      if (g.colors.indexOf(p.color) < 0) g.colors.push(p.color);
      if (p.img && (!g.img || (g.imgRef && !p.imgRef))) { g.img = p.img; g.imgRef = !!p.imgRef; } // 정확한 사진 우선
      g.items.push(p);
    });
    var out = [];
    order.forEach(function (k) {
      var g = groups[k];
      var nameC = compact(g.name), hay = compact(g.name + ' ' + g.code + ' ' + g.colors.join(' ')), aliasC = compact(g.alias);
      var words = String(g.name).toUpperCase().split(/[\s\/\-]+/);
      var score = 0, ok = true, hits = 0;
      tokens.forEach(function (t) {
        if (!ok) return;
        var hit = false, cand = [];
        if (t.en) cand.push(compact(t.en));
        if (t.ko) cand.push(compact(t.ko));
        if (t.raw) cand.push(compact(t.raw));
        cand.forEach(function (c) {
          if (!c || hit) return;
          if (words.some(function (w) { return compact(w) === c; })) { score += 6; hit = true; }
          else if (nameC.indexOf(c) === 0) { score += 5; hit = true; }
          else if (words.some(function (w) { return compact(w).indexOf(c) === 0; })) { score += 4; hit = true; }
          else if (hay.indexOf(c) >= 0) { score += 2; hit = true; }
          else if (aliasC && aliasC.indexOf(c) >= 0) { score += 5; hit = true; }
        });
        if (hit) hits++;
        else if (t.raw && /[\uAC00-\uD7A3]/.test(t.raw)) score -= 1; // 사전에 없는 한글 단어는 무시(감점만)
        else ok = false;
      });
      if (!ok || !hits) return;
      if (compact(g.code) === compact(q)) score += 20;
      out.push({ g: g, score: score - nameC.length / 100 });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, limit || 30).map(function (x) { return x.g; });
  }

  window.TSSearch = { search: search, tokenize: tokenize, KO_DICT: KO_DICT };
})();
