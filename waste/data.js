/* =========================================================================
   수성구 대형폐기물 품목·수수료 데이터
   출처: 대구광역시 수성구 「대형폐기물의 품목 및 수수료기준」 게시 간판 사진
        (attachments/2027-01-02/camera-3a615882adb74d1b9a6126dc94246939.jpg, 2027-01-02 촬영)
   판독: 인쇄 62품목 / 114개 규격행  +  손글씨·스티커 추가 10품목 / 12개 규격행
   - src:'print'  인쇄된 기준표
   - src:'hand'   간판에 손글씨·빨간 스티커로 덧붙인 항목 (화면에 「추가」 배지)
   - confirm:true 손글씨 판독이 불확실해 현장 확인이 필요한 항목 (화면에 「확인 필요」 배지)
   2027-01-02 사용자 확정으로 손글씨 3건의 확인 필요를 모두 해제했다.
   - 전동킥보드 3,000원 (「킥보드3000」)
   - 온수매트 싱글 3,000원 · 싱글 이상(더블 등) +1,000원 → 4,000원 (「온수매트 싱글3000 싱글이상 +1000」)
   - 식탁 대리석 상판(별도) 4,000원 (「대리석상판 -4000」, 스피커는 인쇄 기준 2,000원 유지)
   현재 confirm:true 인 항목은 없다.
   ========================================================================= */
(function () {
  'use strict';

  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[\s·.,()\-_/]/g, '');
  const has = (t, kws) => kws.some(k => t.includes(norm(k)));
  const V = (label, price, m, extra) => Object.assign({ label: label, price: price, m: m }, extra || {});
  const K = (label, price, kws, extra) => Object.assign({ label: label, price: price, kw: kws, m: c => has(c.text, kws) }, extra || {});
  const fmt = n => (Math.round(n * 100) / 100).toLocaleString('ko-KR');

  const CATS = [
    { id: 'all',       name: '전체' },
    { id: 'furniture', name: '가구' },
    { id: 'appliance', name: '가전·전자' },
    { id: 'bath',      name: '주방·욕실' },
    { id: 'living',    name: '생활·건축' },
    { id: 'leisure',   name: '여가·기타' },
    { id: 'hand',      name: '현장 추가' }
  ];

  const ITEMS = [
    /* ───────────────────────── 인쇄 기준표 · 가구 ───────────────────────── */
    {
      id: 'mirror', name: '거울·액자', cat: 'furniture', src: 'print', kind: 'dims',
      aliases: ['거울', '액자', '전신거울', '벽거울', '그림액자', '거울·액자', '거울 액자'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('70cm×100cm 이상', 3000, c => c.w >= 70 && c.h >= 100),
        V('40cm×80cm 이상', 2000, c => c.w >= 40 && c.h >= 80),
        V('40cm×80cm 미만', 1000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'dolchim', name: '돌침대', cat: 'furniture', src: 'print', kind: 'persons',
      aliases: ['돌침대', '흙침대', '돌침대 2인', '돌침대 1인'],
      helper: { options: [1, 2] },
      vars: [
        V('2인용', 20000, c => c.persons != null && c.persons >= 2),
        V('1인용', 15000, c => c.persons != null && c.persons <= 1)
      ]
    },
    {
      id: 'mungap', name: '문갑', cat: 'furniture', src: 'print', kind: 'len',
      aliases: ['문갑'],
      helper: { label: '길이', unit: 'cm' },
      vars: [
        V('120cm 이상', 3000, c => c.len != null && c.len >= 120),
        V('120cm 미만', 2000, c => c.len != null && c.len < 120)
      ]
    },
    {
      id: 'drawer', name: '서랍장', cat: 'furniture', src: 'print', kind: 'tiers',
      aliases: ['서랍장', '서랍', '드레서', '수납서랍'],
      helper: { options: [4, 5, 6], lowLabel: '3단 이하' },
      vars: [
        V('6단', 8000, c => c.tiers != null && c.tiers >= 6),
        V('5단', 7000, c => c.tiers != null && Math.round(c.tiers) === 5),
        V('4단', 5000, c => c.tiers != null && Math.round(c.tiers) === 4),
        V('3단 이하', 3000, c => c.tiers != null && c.tiers <= 3)
      ]
    },
    {
      id: 'sofa', name: '쇼파', cat: 'furniture', src: 'print', kind: 'sofa',
      aliases: ['쇼파', '소파', '카우치', 'sofa', '쇼파 1인', '쇼파 2인', '쇼파 3인', '쇼파 4인'],
      helper: { options: [1, 2, 3, 4, 5] },
      // 기준표 인쇄행(전체 기준표 탭에서 그대로 보여 줄 원문)
      vars: [
        V('1인 추가 시', 1000),
        V('1인용', 3000)
      ],
      // 검색 계산용: 1인용 3,000 + 1인 추가마다 1,000
      build: c => {
        const mk = n => ({
          label: n === 1 ? '1인용' : n + '인용',
          price: 3000 + (n - 1) * 1000,
          spec: n === 1 ? '1인용' : n + '인용 · 1인 추가 ' + (n - 1) + '×1,000',
          sel: false
        });
        const n0 = c.persons != null && c.persons >= 1 ? Math.floor(c.persons) : null;
        const entries = [];
        if (n0) entries.push(Object.assign(mk(n0), { sel: true, auto: true }));
        [1, 2, 3, 4, 5].forEach(k => { if (!n0 || k !== n0) entries.push(Object.assign(mk(k), { alt: true })); });
        return { entries: entries, hint: n0 ? null : '인원수를 골라 주세요 — 1인용 3,000원, 1인 추가마다 1,000원' };
      }
    },
    {
      id: 'table', name: '식탁(탁자)', cat: 'furniture', src: 'print', kind: 'persons',
      aliases: ['식탁', '탁자', '테이블', '밥상', '식탁 테이블'],
      helper: { options: [4, 6] },
      note: '대리석 상판은 별도 4,000원(손글씨 — 「대리석 상판」으로 검색)',
      vars: [
        V('6인용', 5000, c => null),
        V('4인용 이하', 3000, c => null)
      ],
      build: c => {
        const n = c.persons != null ? Math.floor(c.persons) : null;
        const six = { label: '6인용', price: 5000, spec: '6인용', sel: false };
        const four = { label: '4인용 이하', price: 3000, spec: '4인용 이하', sel: false };
        if (n == null) return { entries: [Object.assign(six, { alt: true }), Object.assign(four, { alt: true })], hint: '인원수를 골라 주세요 (4인용 이하 3,000원 · 6인용 5,000원)' };
        if (n >= 6) { six.sel = true; six.auto = true; return { entries: [six, Object.assign(four, { alt: true })] }; }
        if (n === 5) {
          six.sel = true; six.auto = true;
          six.warn = '5인용은 기준표에 없어 6인용(5,000원) 기준으로 계산했어요 — 현장 확인';
          return { entries: [six, Object.assign(four, { alt: true })] };
        }
        four.sel = true; four.auto = true;
        return { entries: [four, Object.assign(six, { alt: true })] };
      }
    },
    {
      id: 'shoe', name: '신발장', cat: 'furniture', src: 'print', kind: 'dims',
      aliases: ['신발장', '현관장', '신발함'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('90cm×150cm 이상', 6000, c => c.w >= 90 && c.h >= 150),
        V('90cm×150cm 미만', 3000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'chair', name: '의자', cat: 'furniture', src: 'print', kind: 'choice',
      aliases: ['의자', '체어', '책상의자', '사무의자'],
      vars: [
        V('대형 (팔걸이 의자)', 2000, c => (has(c.text, ['팔걸이', '대형', '사무', '게이밍', '안락', '리클라이너']) && !c.text.includes('없')), { kw: ['팔걸이', '대형', '사무의자'] }),
        V('소형 (팔걸이 없는 의자)', 1000, c => has(c.text, ['소형', '없는', '플라스틱', '원목', '스툴', '팔걸이없', '등받이']), { kw: ['소형', '팔걸이 없는'] })
      ]
    },
    {
      id: 'jangnong', name: '장롱', cat: 'furniture', src: 'print', kind: 'len',
      aliases: ['장롱', '장농', '옷장'],
      helper: { label: '장 폭', unit: 'cm' },
      vars: [
        V('120cm장 1쪽', 15000, c => c.len != null && c.len >= 120),
        V('90cm장 1쪽', 10000, c => c.len != null && c.len >= 90)
      ]
    },
    {
      id: 'display', name: '장식장', cat: 'furniture', src: 'print', kind: 'dims',
      aliases: ['장식장', '진열장', '유리장'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('120cm×180cm 이상', 13000, c => c.w >= 120 && c.h >= 180),
        V('90cm×180cm 이상', 9000, c => c.w >= 90 && c.h >= 180),
        V('90cm×180cm 미만', 3000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'desk', name: '책상', cat: 'furniture', src: 'print', kind: 'choice',
      aliases: ['책상', '데스크', '컴퓨터책상', '공부상'],
      vars: [
        K('양수·대형', 6000, ['양수', '양쪽', '양면', '대형', '사무']),
        K('편수·소형', 5000, ['편수', '한쪽', '소형', '일자', '학생'])
      ]
    },
    {
      id: 'bookshelf', name: '책장(책꽂이)', cat: 'furniture', src: 'print', kind: 'dims',
      aliases: ['책장', '책꽂이', '북쉘프'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('120cm×180cm 이상', 10000, c => c.w >= 120 && c.h >= 180),
        V('50cm×90cm 초과', 6000, c => c.w != null && c.h != null && (c.w > 50 || c.h > 90)),
        V('50cm×90cm 미만', 3000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'bed', name: '침대', cat: 'furniture', src: 'print', kind: 'choice',
      aliases: ['침대', '매트리스', '더블침대', '싱글침대', '침대 구조물', '침대 매트리스'],
      vars: [
        V('2인용(더블) 구조물', 6000, c => { const t = c.text, mat = t.includes('매트리스'), two = c.persons >= 2 || has(t, ['더블', '2인', '퀸', '킹']), one = c.persons === 1 || has(t, ['싱글', '1인']); return !mat && two && !one; }, { kw: ['더블', '2인', '구조물'] }),
        V('1인용(싱글) 구조물', 5000, c => { const t = c.text, mat = t.includes('매트리스'), two = c.persons >= 2 || has(t, ['더블', '2인', '퀸', '킹']), one = c.persons === 1 || has(t, ['싱글', '1인']); return !mat && one && !two; }, { kw: ['싱글', '1인', '구조물'] }),
        V('2인용(더블) 매트리스', 7000, c => { const t = c.text, mat = t.includes('매트리스'), two = c.persons >= 2 || has(t, ['더블', '2인', '퀸', '킹']), one = c.persons === 1 || has(t, ['싱글', '1인']); return mat && two && !one; }, { kw: ['매트리스', '더블'] }),
        V('1인용(싱글) 매트리스', 5000, c => { const t = c.text, mat = t.includes('매트리스'), two = c.persons >= 2 || has(t, ['더블', '2인', '퀸', '킹']), one = c.persons === 1 || has(t, ['싱글', '1인']); return mat && one && !two; }, { kw: ['매트리스', '싱글'] })
      ]
    },
    {
      id: 'cabinet', name: '캐비넷', cat: 'furniture', src: 'print', kind: 'dims',
      aliases: ['캐비넷', '캐비닛', '서류함', '철제캐비닛', '철제함'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('90cm×150cm 이상', 5000, c => c.w >= 90 && c.h >= 150),
        V('90cm×150cm 미만', 3000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'dresser', name: '화장대', cat: 'furniture', src: 'print', kind: 'choice',
      aliases: ['화장대', '드레싱테이블', '화장품장'],
      vars: [
        V('거울 부착', 6000, c => has(c.text, ['부착', '거울있', '거울 있']) || (c.text.includes('거울') && !has(c.text, ['미부착', '거울없', '거울 없', '없음', '없'])), { kw: ['부착', '거울부착'] }),
        V('거울 미부착', 3000, c => has(c.text, ['미부착', '거울없', '거울 없', '없음', '거울빼']), { kw: ['미부착', '거울없', '없음'] })
      ]
    },
    {
      id: 'sang', name: '상(판)', cat: 'furniture', src: 'print', kind: 'fixed',
      aliases: ['상(판)', '제사상', '상판', '상'],
      note: '간판 인쇄 표기 그대로 「상(판)」',
      vars: [V('모든 규격', 2000)]
    },

    /* ───────────────────────── 인쇄 기준표 · 가전·전자 ───────────────────────── */
    {
      id: 'humidifier', name: '가습기', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['가습기', '가습'],
      vars: [V('모든 규격', 1000)]
    },
    {
      id: 'gasoven', name: '가스오븐렌지', cat: 'appliance', src: 'print', kind: 'len',
      aliases: ['가스오븐렌지', '가스오븐', '오븐렌지', '오븐'],
      helper: { label: '높이', unit: 'cm' },
      note: '인쇄된 기준은 「높이 1m 이상」 한 줄뿐이에요. 1m 미만은 기준표에 없어 현장 확인이 필요해요.',
      vars: [V('높이 1m 이상', 5000, c => c.len == null || c.len >= 100)]
    },
    {
      id: 'airpurifier', name: '공기청정기', cat: 'appliance', src: 'print', kind: 'len',
      aliases: ['공기청정기', '공청기', '공기청정'],
      helper: { label: '높이', unit: 'cm' },
      note: '인쇄된 기준은 「높이 1m 이상」 한 줄뿐이에요. 1m 미만은 기준표에 없어 현장 확인이 필요해요.',
      vars: [V('높이 1m 이상', 3000, c => c.len == null || c.len >= 100)]
    },
    {
      id: 'smallappliance', name: '그 밖의 소형가전', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['그 밖의 소형가전', '소형가전', '소형 가전', '기타가전', '토스터', '믹서기', '전기포트', '에어프라이어'],
      vars: [V('모든 규격', 1000)]
    },
    {
      id: 'heater', name: '난로', cat: 'appliance', src: 'print', kind: 'choice',
      aliases: ['난로', '히터', '라디에이터', '석유난로', '전기난로'],
      vars: [
        K('석유난로', 3000, ['석유', '기름', '등유', '유류']),
        K('전기난로', 2000, ['전기', '히터', '라디에이터'])
      ]
    },
    {
      id: 'fridge', name: '냉장고', cat: 'appliance', src: 'print', kind: 'liters',
      aliases: ['냉장고', '냉장', '냉동고', '김치냉장고', '업소용냉장고'],
      helper: { label: '용량', unit: 'L' },
      vars: [
        V('500리터 이상', 9000, c => c.liters != null && c.liters >= 500),
        V('300리터 이상', 7000, c => c.liters != null && c.liters >= 300),
        V('300리터 미만', 5000, c => c.liters != null && c.liters < 300)
      ]
    },
    {
      id: 'iron', name: '다리미', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['다리미', '스팀다리미'],
      vars: [V('모든 규격', 1000)]
    },
    {
      id: 'fan', name: '선풍기', cat: 'appliance', src: 'print', kind: 'choice',
      aliases: ['선풍기', '팬', '스탠드선풍기', '벽걸이선풍기'],
      vars: [
        K('업소용', 2000, ['업소', '상업', '매장', '영업']),
        K('가정용', 1000, ['가정', '집', '가정용', '가정집'])
      ]
    },
    {
      id: 'washer', name: '세탁기', cat: 'appliance', src: 'print', kind: 'kg',
      aliases: ['세탁기', '드럼세탁기', '통돌이', '워싱기'],
      helper: { label: '무게', unit: 'kg' },
      vars: [
        V('8kg 이상', 6000, c => c.kg != null && c.kg >= 8),
        V('8kg 미만', 5000, c => c.kg != null && c.kg < 8)
      ]
    },
    {
      id: 'speaker', name: '스피커', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['스피커', '오디오', '앰프', '스피커박스'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'dishwasher', name: '식기세척기', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['식기세척기', '식세기', '식기세척'],
      vars: [V('모든 규격', 3000)]
    },
    {
      id: 'aircon', name: '에어컨', cat: 'appliance', src: 'print', kind: 'pyeong',
      aliases: ['에어컨', '에어콘', '벽걸이에어컨', '스탠드에어컨', '냉방기'],
      helper: { label: '평형', unit: '평' },
      vars: [
        V('264㎡형(80평) 이상', 8000, c => c.pyeong != null && c.pyeong >= 80),
        V('66㎡형(30평) 이상', 6000, c => c.pyeong != null && c.pyeong >= 30),
        V('66㎡형(30평) 미만', 3000, c => c.pyeong != null && c.pyeong < 30)
      ]
    },
    {
      id: 'arcade', name: '오락기', cat: 'appliance', src: 'print', kind: 'len',
      aliases: ['오락기', '게임기', '아케이드', '인형뽑기', '뽑기기계'],
      helper: { label: '높이', unit: 'cm' },
      note: '인쇄된 기준은 「업소용 (높이 100cm 미만)」 한 줄이에요.',
      vars: [V('업소용 (높이 100cm 미만)', 3000, c => c.len == null || c.len < 100)]
    },
    {
      id: 'juk', name: '전축(케이스포함)', cat: 'appliance', src: 'print', kind: 'dims',
      aliases: ['전축', '축음기', '전축 케이스', '전축(케이스포함)'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('70cm×65cm 이상', 10000, c => c.w >= 70 && c.h >= 65),
        V('70cm×65cm 미만', 7000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'eblanket', name: '전기담요', cat: 'appliance', src: 'print', kind: 'choice',
      aliases: ['전기담요', '전기요', '전기장판', '옥매트'],
      vars: [
        V('전기장판', 2000, c => has(c.text, ['전기장판', '장판']) || c.text.includes('전기담요') || c.text.includes('전기요'), { kw: ['전기장판', '장판'] }),
        V('옥매트 (2인용)', 6000, c => has(c.text, ['옥매트', '옥']) && (c.persons >= 2 || has(c.text, ['더블', '2인', '퀸', '킹'])), { kw: ['옥매트 2인', '더블'] }),
        V('옥매트 (1인용)', 3000, c => has(c.text, ['옥매트', '옥']) && (c.persons === 1 || has(c.text, ['싱글', '1인'])), { kw: ['옥매트 1인', '싱글'] })
      ]
    },
    {
      id: 'microwave', name: '전자(가스)렌지', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['전자렌지', '전자레인지', '가스렌지', '가스레인지', '렌지', '전자(가스)렌지'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'vacuum', name: '청소기', cat: 'appliance', src: 'print', kind: 'choice',
      aliases: ['청소기', '진공청소기', '무선청소기', '로봇청소기'],
      vars: [
        K('업소용', 2000, ['업소', '상업', '매장', '영업']),
        K('가정용', 1000, ['가정', '집', '가정용', '가정집'])
      ]
    },
    {
      id: 'computer', name: '컴퓨터(개별)', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['컴퓨터', '모니터', '본체', '노트북', 'pc', '데스크탑', '컴퓨터본체'],
      vars: [V('모니터, 본체, 노트북', 2000)]
    },
    {
      id: 'spinner', name: '탈수기', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['탈수기'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'tv', name: '텔레비전(TV)', cat: 'appliance', src: 'print', kind: 'inch',
      aliases: ['TV', '티비', '텔레비전', '텔레비', '티브이'],
      helper: { label: '화면 크기', unit: '인치' },
      vars: [
        V('42인치 이상', 6000, c => c.inch != null && c.inch >= 42),
        V('42인치 미만', 3000, c => c.inch != null && c.inch < 42)
      ]
    },
    {
      id: 'fax', name: '팩스기기', cat: 'appliance', src: 'print', kind: 'fixed',
      aliases: ['팩스기기', '팩스', '팩시밀리', '팩스기'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'copier', name: '복사기', cat: 'appliance', src: 'print', kind: 'len',
      aliases: ['복사기', '프린터', '복합기'],
      helper: { label: '높이', unit: 'cm' },
      note: '인쇄된 기준은 「높이 1m 이상」 한 줄뿐이에요.',
      vars: [V('높이 1m 이상', 7000, c => c.len == null || c.len >= 100)]
    },

    /* ───────────────────────── 인쇄 기준표 · 주방·욕실 ───────────────────────── */
    {
      id: 'toilet', name: '변기', cat: 'bath', src: 'print', kind: 'choice',
      aliases: ['변기', '양변기', '좌변기', '소변기', '화장실변기', '변기통'],
      vars: [
        K('좌변기', 5000, ['좌변기', '양변기', '앉']),
        K('소변기', 3000, ['소변기', '남자', '벽걸이']),
        K('유아용', 2000, ['유아', '어린이', '아기', '키즈'])
      ]
    },
    {
      id: 'basin', name: '세면대', cat: 'bath', src: 'print', kind: 'fixed',
      aliases: ['세면대', '세면기', '세면볼', '싱크볼'],
      vars: [V('개 당', 3000)]
    },
    {
      id: 'sink', name: '싱크대', cat: 'bath', src: 'print', kind: 'dims',
      aliases: ['싱크대', '씽크대', '개수대', '주방싱크대', '싱크'],
      helper: { label: '가로×세로', unit: 'cm' },
      vars: [
        V('120cm×50cm 이상 1쪽', 7000, c => c.w >= 120 && c.h >= 50),
        V('120cm×50cm 미만 1쪽', 5000, c => c.w != null && c.h != null)
      ]
    },
    {
      id: 'ricetub', name: '쌀통', cat: 'bath', src: 'print', kind: 'fixed',
      aliases: ['쌀통', '쌀보관함'],
      vars: [V('모든 규격', 2000)]
    },

    /* ───────────────────────── 인쇄 기준표 · 생활·건축 ───────────────────────── */
    {
      id: 'bags', name: '가방류', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['가방류', '가방', '백팩', '여행가방', '핸드백', '서류가방'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'sack', name: '마대', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['마대', '포대', '자루', '마대자루'],
      vars: [V('20kg', 3000)]
    },
    {
      id: 'wood', name: '목재', cat: 'living', src: 'print', kind: 'kgper',
      aliases: ['목재', '나무', '판자', '합판', '원목', '목자재'],
      helper: { label: '무게', unit: 'kg' },
      vars: [V('kg 당', 1000)],
      build: c => {
        const kg = c.kg;
        if (kg != null && kg > 0) {
          const price = Math.round(kg * 1000);
          return { entries: [{ label: kg + 'kg', price: price, spec: kg + 'kg · kg당 1,000원', sel: true, auto: true }] };
        }
        return {
          entries: [{ label: '1kg', price: 1000, spec: '1kg · kg당 1,000원', sel: false, alt: true }],
          hint: '무게(kg)를 입력해 주세요 — kg당 1,000원'
        };
      }
    },
    {
      id: 'door', name: '문짝·창문', cat: 'living', src: 'print', kind: 'm2',
      aliases: ['문짝', '창문', '문', '창틀', '샷시', '도어', '방화문', '창호'],
      helper: { label: '면적', unit: '㎡' },
      vars: [V('1㎡ 당', 2000)],
      build: c => {
        const a = c.m2;
        if (a != null && a > 0) {
          return { entries: [{ label: fmt(a) + '㎡', price: Math.round(a * 2000), spec: fmt(a) + '㎡ · 1㎡당 2,000원', sel: true, auto: true }] };
        }
        return {
          entries: [{ label: '1㎡', price: 2000, spec: '1㎡ · 1㎡당 2,000원', sel: false, alt: true }],
          hint: '면적(㎡)을 입력하거나 가로×세로(cm)를 함께 적어 주세요 — 1㎡당 2,000원'
        };
      }
    },
    {
      id: 'tank', name: '물탱크(F.R.P)', cat: 'living', src: 'print', kind: 'm3',
      aliases: ['물탱크', '탱크', 'frp', '물통', '물탱크(f.r.p)'],
      helper: { label: '용량', unit: '㎥' },
      vars: [
        V('1㎥ 이상', 10000, c => c.m3 != null && c.m3 >= 1),
        V('1㎥ 미만', 5000, c => c.m3 != null && c.m3 < 1)
      ]
    },
    {
      id: 'clock', name: '벽시계', cat: 'living', src: 'print', kind: 'len',
      aliases: ['벽시계', '시계', '괘종시계', '벽걸이시계'],
      helper: { label: '크기', unit: 'cm' },
      note: '간판 표기 그대로 — 대형 1.5m 이상 · 중형 0.5m 이상 · 소형 0.5m 미만',
      vars: [
        V('대형 (1.5m 이상)', 3000, c => c.len != null && c.len >= 150),
        V('중형 (0.5m 이상)', 2000, c => c.len != null && c.len >= 50),
        V('소형 (0.5m 미만)', 1000, c => c.len != null && c.len < 50)
      ]
    },
    {
      id: 'extinguisher', name: '소화기', cat: 'living', src: 'print', kind: 'kg',
      aliases: ['소화기', '분말소화기', '소화기구'],
      helper: { label: '무게', unit: 'kg' },
      note: '기준표 무게 구간: 3.3kg 이하 · 6.5kg 이하 · 20kg 이상 (그 사이 무게는 표에 없어요)',
      vars: [
        V('3.3kg 이하', 3000, c => c.kg != null && c.kg <= 3.3),
        V('6.5kg 이하', 5000, c => c.kg != null && c.kg <= 6.5),
        V('20kg 이상', 18000, c => c.kg != null && c.kg >= 20)
      ]
    },
    {
      id: 'clotheshanger', name: '옷걸이', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['옷걸이', '옷걸이대'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'glass', name: '유리', cat: 'living', src: 'print', kind: 'm2',
      aliases: ['유리', '판유리', '유리판', '강화유리'],
      helper: { label: '면적', unit: '㎡' },
      vars: [V('1㎡ 당', 2000)],
      build: c => {
        const a = c.m2;
        if (a != null && a > 0) {
          return { entries: [{ label: fmt(a) + '㎡', price: Math.round(a * 2000), spec: fmt(a) + '㎡ · 1㎡당 2,000원', sel: true, auto: true }] };
        }
        return {
          entries: [{ label: '1㎡', price: 2000, spec: '1㎡ · 1㎡당 2,000원', sel: false, alt: true }],
          hint: '면적(㎡)을 입력하거나 가로×세로(cm)를 함께 적어 주세요 — 1㎡당 2,000원'
        };
      }
    },
    {
      id: 'stroller', name: '유모차', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['유모차', '베이비카'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'bedding', name: '이불 등', cat: 'living', src: 'print', kind: 'choice',
      aliases: ['이불', '이불 등', '솜이불', '일반이불', '발매트', '담요'],
      vars: [
        K('솜이불 (장당)', 2000, ['솜']),
        K('일반이불 (장당)', 1000, ['일반', '이불', '담요', '패드']),
        K('발매트', 1000, ['발매트', '발닦', '발 매트'])
      ]
    },
    {
      id: 'carpet', name: '카펫', cat: 'living', src: 'print', kind: 'm2',
      aliases: ['카펫', '카페트', '러그', '양탄자'],
      helper: { label: '면적', unit: '㎡', hint: '평으로 적어도 돼요 (예: 2평)' },
      vars: [V('3.3㎡ 당', 5000)],
      build: c => {
        const a = c.m2;
        if (a != null && a > 0) {
          const units = Math.max(1, Math.ceil(a / 3.3 - 1e-9));
          return { entries: [{ label: fmt(a) + '㎡ (' + units + '평)', price: units * 5000, spec: fmt(a) + '㎡ · 3.3㎡당 5,000 × ' + units, sel: true, auto: true }] };
        }
        return {
          entries: [{ label: '3.3㎡ (1평)', price: 5000, spec: '3.3㎡ · 3.3㎡당 5,000원', sel: false, alt: true }],
          hint: '면적(㎡ 또는 평)을 입력해 주세요 — 3.3㎡당 5,000원'
        };
      }
    },
    {
      id: 'jar', name: '항아리(1개당)', cat: 'living', src: 'print', kind: 'choice',
      aliases: ['항아리', '옹기', '장독', '독', '항아리 1개'],
      vars: [
        V('대형 (1㎥ 이상)', 5000, c => has(c.text, ['대형', '큰']) || (c.m3 != null && c.m3 >= 1), { kw: ['대형'] }),
        V('중형 (0.5㎥ 이상)', 2000, c => has(c.text, ['중형', '중간']) || (c.m3 != null && c.m3 >= 0.5 && c.m3 < 1), { kw: ['중형'] }),
        V('소형 (0.5㎥ 미만)', 1000, c => has(c.text, ['소형', '작은']) || (c.m3 != null && c.m3 < 0.5), { kw: ['소형'] })
      ]
    },
    {
      id: 'icebox', name: '아이스박스', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['아이스박스', '아이스 박스'],
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'pet', name: '애완동물용 집', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['애완동물용 집', '애완동물 집', '애완동물', '개집', '강아지집', '고양이집', '펫하우스'],
      vars: [V('모든 규격', 3000)]
    },
    {
      id: 'pallet', name: '파렛트', cat: 'living', src: 'print', kind: 'fixed',
      aliases: ['파렛트', '팔레트', '파렛'],
      vars: [V('모든 규격', 3000)]
    },

    /* ───────────────────────── 인쇄 기준표 · 여가·기타 ───────────────────────── */
    {
      id: 'aquarium', name: '수족관', cat: 'leisure', src: 'print', kind: 'm3',
      aliases: ['수족관', '어항', '수조', 'aquarium'],
      helper: { label: '용량', unit: '㎥' },
      note: '1㎥ 이상은 1㎥당 6,000원(㎥ 올림 계산)',
      vars: [
        V('1㎥ 이상 1㎥ 당', 6000),
        V('0.5㎥ 이상 1㎥ 미만', 9000),
        V('0.5㎥ 미만', 5000)
      ],
      build: c => {
        const v = c.m3;
        const one = { label: '1㎥ 이상 1㎥ 당', price: 6000, spec: '1㎥ · 1㎥당 6,000원', sel: false };
        const half = { label: '0.5㎥ 이상 1㎥ 미만', price: 9000, spec: '0.5㎥ 이상 1㎥ 미만', sel: false };
        const small = { label: '0.5㎥ 미만', price: 5000, spec: '0.5㎥ 미만', sel: false };
        if (v != null && v > 0) {
          if (v >= 1) {
            const units = Math.ceil(v - 1e-9);
            return { entries: [{ label: fmt(v) + '㎥ (' + units + '㎥ 기준)', price: units * 6000, spec: fmt(v) + '㎥ · 1㎥당 6,000 × ' + units, sel: true, auto: true }, Object.assign({}, half, { alt: true }), Object.assign({}, small, { alt: true })] };
          }
          if (v >= 0.5) return { entries: [Object.assign(half, { sel: true, auto: true }), Object.assign({}, one, { alt: true }), Object.assign({}, small, { alt: true })] };
          return { entries: [Object.assign(small, { sel: true, auto: true }), Object.assign({}, one, { alt: true }), Object.assign({}, half, { alt: true })] };
        }
        return {
          entries: [Object.assign({}, one, { alt: true }), Object.assign({}, half, { alt: true }), Object.assign({}, small, { alt: true })],
          hint: '용량(㎥)을 입력해 주세요'
        };
      }
    },
    {
      id: 'bike', name: '자전거', cat: 'leisure', src: 'print', kind: 'choice',
      aliases: ['자전거', '바이크', '전기자전거'],
      vars: [
        K('성인용', 3000, ['성인', '어른']),
        K('어린이용', 2000, ['어린이', '아동', '유아', '키즈', '어린'])
      ]
    },
    {
      id: 'toy', name: '장난감(인형 등)', cat: 'leisure', src: 'print', kind: 'kg',
      aliases: ['장난감', '인형', '완구', '레고', '블록'],
      helper: { label: '무게', unit: 'kg' },
      note: '기준표 무게 구간: 5kg · 10kg (10kg 초과는 표에 없어요)',
      vars: [
        V('10kg', 2000, c => c.kg != null && c.kg > 5 && c.kg <= 10),
        V('5kg', 1000, c => c.kg != null && c.kg <= 5)
      ]
    },
    {
      id: 'piano', name: '피아노', cat: 'leisure', src: 'print', kind: 'choice',
      aliases: ['피아노', '그랜드피아노', '업라이트피아노', '디지털피아노'],
      vars: [
        K('그랜드', 18000, ['그랜드']),
        K('업라이트', 13000, ['업라이트', '일반', '세로']),
        K('디지털', 5000, ['디지털', '전자', '키보드'])
      ]
    },

    /* ───────────────────── 현장 추가(손글씨·스티커) — 간판에 덧붙인 항목 ───────────────────── */
    {
      id: 'interfloormat', name: '층간소음방지 매트', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['층간소음방지 매트', '층간소음방지매트', '층간방지 매트', '층간방지', '층간소음', '층간매트', '층간소음매트', '매트'],
      note: '간판 위쪽 손글씨 「층간소음방지매트 3.000」',
      vars: [V('모든 규격', 3000)]
    },
    {
      id: 'walker', name: '보행기', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['보행기', '워커', '실버보행기'],
      note: '손글씨 「보행기 2.000」',
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'ridecar', name: '장난감 전동차', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['장난감 전동차', '전동차', '장난감전동차', '어린이전동차', '전동자동차', '전동카'],
      note: '손글씨 「장난감 전동차 5.000」',
      vars: [V('모든 규격', 5000)]
    },
    {
      id: 'kickboard', name: '전동킥보드', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['전동킥보드', '킥보드', '전동스쿠터', '스쿠터', '전동퀵보드'],
      note: '손글씨 「킥보드 3,000」 — 2027-01-02 금액 확정',
      vars: [V('모든 규격', 3000)]
    },
    {
      id: 'watermat', name: '온수매트', cat: 'hand', src: 'hand', kind: 'choice',
      aliases: ['온수매트', '온수 매트', '매트'],
      note: '손글씨 「온수매트 싱글 3,000 · 싱글 이상 +1,000」 — 2027-01-02 확정 (싱글 3,000원 · 싱글 이상 4,000원)',
      vars: [
        V('싱글', 3000, c => !(c.persons != null && c.persons >= 2) && !has(c.text, ['더블', '2인', '2인용', '퀸', '킹']), { kw: ['싱글'] }),
        V('싱글 이상 (더블 등)', 4000, c => (c.persons != null && c.persons >= 2) || has(c.text, ['더블', '2인', '2인용', '퀸', '킹']), { kw: ['더블', '2인'], spec: '싱글 이상 · 싱글 3,000 + 1,000' })
      ]
    },
    {
      id: 'carseat', name: '카시트', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['카시트', '유아카시트', '아기카시트', '아동카시트'],
      note: '손글씨 「카시트 3.000」',
      vars: [V('모든 규격', 3000)]
    },
    {
      id: 'bidet', name: '비데', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['비데', '세정기', '비데기'],
      note: '변기 옆 빨간 스티커 「비데 2,000원」',
      vars: [V('모든 규격', 2000)]
    },
    {
      id: 'purifier', name: '정수기', cat: 'hand', src: 'hand', kind: 'choice',
      aliases: ['정수기', '냉온수기', '정수'],
      note: '간판 아래 왼쪽 손글씨 「정수기 가정용 3.000 / 업소용 5.000」',
      vars: [
        K('가정용', 3000, ['가정', '집', '가정용']),
        K('업소용', 5000, ['업소', '상업', '사무실', '매장', '업소용'])
      ]
    },
    {
      id: 'foldingscreen', name: '병풍', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['병풍'],
      note: '간판 아래 오른쪽 손글씨 「병풍 3.000」',
      vars: [V('모든 규격', 3000)]
    },
    {
      id: 'marbletop', name: '식탁 대리석 상판(별도)', cat: 'hand', src: 'hand', kind: 'fixed',
      aliases: ['대리석 상판', '대리석상판', '대리석', '식탁 상판', '대리석상판별도'],
      note: '손글씨 「대리석상판 별도 4,000원」 — 2027-01-02 금액 확정 (스피커는 인쇄 기준 2,000원 그대로)',
      vars: [V('별도 상판', 4000)]
    }
  ];

  const STATS = {
    printItems: ITEMS.filter(i => i.src === 'print').length,
    printRows: ITEMS.filter(i => i.src === 'print').reduce((n, i) => n + i.vars.length, 0),
    handItems: ITEMS.filter(i => i.src === 'hand').length,
    handRows: ITEMS.filter(i => i.src === 'hand').reduce((n, i) => n + i.vars.length, 0),
    totalItems: ITEMS.length,
    totalRows: ITEMS.reduce((n, i) => n + i.vars.length, 0)
  };

  window.WASTE = { CATS: CATS, ITEMS: ITEMS, STATS: STATS, norm: norm };
})();
