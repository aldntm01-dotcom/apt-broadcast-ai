/* =========================================================================
 * ethology.js — 고양이 발성·행동 해석 엔진 (순수 클라이언트 사이드)
 *
 * 근거:
 *  - Moelk(1944) / Tavernier et al.(2020) 등의 고양이 발성 분류
 *      · 입 다문 소리: 골골송(purr), 트릴(trill/chirrup)
 *      · 입 벌린 소리: 채터링(chatter), 하악(hiss), 으르렁(growl)
 *      · 열었다 닫는 소리: 야옹(meow), 스퀴크(squeak), 모안(moan)
 *  - 상황(장소)·자세·시간대 단서 + 우리 고양이 사전(사용자 피드백) 가중치
 *
 * 이 파일은 DOM에 의존하지 않습니다. (Node/브라우저 공용 테스트 가능)
 * ========================================================================= */

export const SOUND_TYPES = {
  purr:    { subtype: 'purr',    group: 'closed', label: '골골송',  desc: '입을 다물고 목 안에서 굴리는 울림', emoji: '😽' },
  trill:   { subtype: 'trill',   group: 'closed', label: '트릴',    desc: '입을 다물고 짧게 굴리는 인사 소리 (brrrp)', emoji: '🐱' },
  chatter: { subtype: 'chatter', group: 'open',   label: '채터링',  desc: '입을 벌린 채 이빨을 딱딱거리는 소리', emoji: '🐦' },
  hiss:    { subtype: 'hiss',    group: 'open',   label: '하악',    desc: '숨을 내쉬며 내는 거친 경고음', emoji: '😾' },
  growl:   { subtype: 'growl',   group: 'open',   label: '으르렁',  desc: '낮고 거칠게 울리는 경고음', emoji: '😠' },
  meow:    { subtype: 'meow',    group: 'vowel',  label: '야옹',    desc: '입을 열었다 닫으며 내는 대표적인 요구음', emoji: '🐈' },
  squeak:  { subtype: 'squeak',  group: 'vowel',  label: '스퀴크',  desc: '짧고 높은 새끼 고양이 같은 소리', emoji: '🐥' },
  moan:    { subtype: 'moan',    group: 'vowel',  label: '모안',    desc: '길고 낮게 끌며 우는 소리', emoji: '🌙' },
  unknown: { subtype: 'unknown', group: 'unknown', label: '소리 판별 불가', desc: '소리 특징이 뚜렷하지 않음', emoji: '❔' },
};

export const SOUND_GROUPS = {
  closed:  { group: 'closed',  label: '입 다문 소리',    sub: '골골송 · 트릴',          emoji: '😽', color: '#3E6B5C', bg: '#E6F0EA' },
  open:    { group: 'open',    label: '입 벌린 소리',    sub: '채터링 · 하악 · 으르렁', emoji: '😾', color: '#A4552F', bg: '#FCE8DA' },
  vowel:   { group: 'vowel',   label: '열었다 닫는 소리', sub: '야옹 · 스퀴크 · 모안',   emoji: '🐈', color: '#8A5A12', bg: '#FFF1DF' },
  unknown: { group: 'unknown', label: '소리 없음·판별 불가', sub: '상황·자세만으로 추정', emoji: '❔', color: '#7A7266', bg: '#F3EEE4' },
};

export const ZONES = [
  { id: 'food',   label: '밥그릇 앞', emoji: '🍽️' },
  { id: 'door',   label: '현관·문 앞', emoji: '🚪' },
  { id: 'litter', label: '화장실',    emoji: '🧹' },
  { id: 'window', label: '창가',      emoji: '🪟' },
  { id: 'living', label: '거실·소파', emoji: '🛋️' },
  { id: 'other',  label: '기타',      emoji: '📍' },
];

export const POSTURES = [
  { id: 'sit',      label: '앉아 있다' },
  { id: 'loaf',     label: '엎드려 있다(식빵)' },
  { id: 'rub',      label: '몸을 문지른다' },
  { id: 'tailUp',   label: '꼬리를 세웠다' },
  { id: 'tailSwish',label: '꼬리를 흔든다' },
  { id: 'tailPuff', label: '꼬리를 부풀렸다' },
  { id: 'earsBack', label: '귀를 뒤로 접었다' },
  { id: 'crouch',   label: '몸을 웅크렸다' },
  { id: 'stare',    label: '나를 쳐다본다' },
  { id: 'sniff',    label: '냄새를 맡는다' },
  { id: 'stretch',  label: '기지개를 켠다' },
  { id: 'pace',     label: '서성인다' },
  { id: 'knead',    label: '앞발을 꾹꾹 누른다' },
  { id: 'playBow',  label: '엉덩이를 들썩인다' },
  { id: 'hissFace', label: '입을 크게 벌리고 이빨을 보인다' },
];

export const TIME_BUCKETS = {
  dawn:      { id: 'dawn',      label: '새벽 (4~8시)',      note: '고양이가 가장 활동적인 시간이에요.' },
  morning:   { id: 'morning',   label: '오전 (8~12시)',     note: '아침 식사·관심 요구가 많은 시간대예요.' },
  afternoon: { id: 'afternoon', label: '오후 (12~17시)',    note: '대체로 낮잠을 자는 조용한 시간대예요.' },
  evening:   { id: 'evening',   label: '저녁 (17~21시)',    note: '집사 귀가·저녁 식사로 요구가 늘는 시간대예요.' },
  night:     { id: 'night',     label: '밤 (21~4시)',       note: '조용한 밤, 관심이나 놀이를 찾는 시간대예요.' },
};

export function timeBucket(date = new Date()) {
  const h = date.getHours();
  if (h >= 4 && h < 8) return TIME_BUCKETS.dawn;
  if (h >= 8 && h < 12) return TIME_BUCKETS.morning;
  if (h >= 12 && h < 17) return TIME_BUCKETS.afternoon;
  if (h >= 17 && h < 21) return TIME_BUCKETS.evening;
  return TIME_BUCKETS.night;
}

/* -------------------------------------------------------------------------
 * 뜻(의도) 후보 12종
 *  - prior: 기본 사전 확률 (요구·인사·편안함이 일상에서 가장 흔함)
 *  - sound:   소리군별 우도비 (지정 안 된 군은 1)
 *  - subtype: 세부 소리별 우도비
 *  - zone:    장소별 우도비
 *  - posture: 자세별 우도비
 *  - time:    시간대별 우도비
 *  우도비 1 = 중립, >1 = 지지, <1 = 반대.
 * ----------------------------------------------------------------------- */
export const INTENTS = {
  food: {
    id: 'food', emoji: '🍽️', label: '배고파요 · 밥 달라', short: '배고픔·밥 요구',
    desc: '밥그릇을 보며 짧게 야옹하고 그릇이나 당신을 번갈아 쳐다보는 전형적인 식사 요구예요.',
    prior: 0.11,
    sound: { vowel: 2.2, closed: 1.2, open: 0.4 },
    subtype: { meow: 1.5, squeak: 1.05, moan: 0.55, trill: 1.15, purr: 0.9, chatter: 0.3, hiss: 0.15, growl: 0.2 },
    zone: { food: 4.2, living: 1.4, door: 1.3, window: 0.7, litter: 0.5, other: 1.2 },
    posture: { rub: 1.9, stare: 1.9, tailUp: 1.7, sit: 1.4, knead: 1.4, pace: 1.6, tailSwish: 1.2, loaf: 1.0, crouch: 0.5, hissFace: 0.2, earsBack: 0.6, tailPuff: 0.4 },
    time: { dawn: 1.35, morning: 1.1, afternoon: 1.0, evening: 1.4, night: 0.95 },
  },
  attention: {
    id: 'attention', emoji: '🎣', label: '관심받고 싶어요 · 놀아 줘', short: '관심·놀이 요구',
    desc: '당신 앞에 앉아 쳐다보며 야옹하거나, 엉덩이를 들썩이며 놀이를 유도하는 신호예요.',
    prior: 0.12,
    sound: { vowel: 2.0, closed: 1.6, open: 0.4 },
    subtype: { meow: 1.55, trill: 1.35, squeak: 1.35, purr: 1.0, moan: 0.8, chatter: 0.2, hiss: 0.1, growl: 0.15 },
    zone: { living: 2.7, other: 1.5, door: 1.2, window: 0.9, food: 1.0, litter: 0.5 },
    posture: { stare: 2.2, rub: 1.8, tailUp: 1.7, playBow: 2.5, pace: 1.5, sit: 1.3, loaf: 0.8, stretch: 1.3, knead: 1.4, earsBack: 0.4, hissFace: 0.2, crouch: 0.4, tailPuff: 0.3 },
    time: { dawn: 1.1, morning: 1.0, afternoon: 1.0, evening: 1.3, night: 1.2 },
  },
  door: {
    id: 'door', emoji: '🚪', label: '문 열어 주세요 · 드나들고 싶어요', short: '문·드나듦 요구',
    desc: '문 앞에 앉아 야옹하거나 서성이며 밖/안으로 드나들고 싶어 하는 신호예요.',
    prior: 0.09,
    sound: { vowel: 2.0, closed: 1.3, open: 0.4 },
    subtype: { meow: 1.55, moan: 1.25, trill: 1.0, squeak: 1.0, purr: 0.7, chatter: 0.25, hiss: 0.15, growl: 0.25 },
    zone: { door: 4.6, window: 1.5, living: 1.2, litter: 1.0, other: 1.1, food: 0.8 },
    posture: { pace: 2.0, stare: 1.7, rub: 1.3, sit: 1.3, tailUp: 1.4, sniff: 1.2, crouch: 0.6, hissFace: 0.15, tailPuff: 0.3, playBow: 0.8 },
    time: { dawn: 1.1, morning: 1.0, afternoon: 1.0, evening: 1.2, night: 1.1 },
  },
  greeting: {
    id: 'greeting', emoji: '👋', label: '반가워요 · 인사', short: '인사·반가움',
    desc: '꼬리를 세우고 몸을 비비며 짧은 트릴(brrrp)로 반기는, 가족에게 보내는 애정 어린 인사예요.',
    prior: 0.11,
    sound: { closed: 3.2, vowel: 1.6, open: 0.3 },
    subtype: { trill: 2.8, purr: 1.35, meow: 1.3, squeak: 1.1, moan: 0.5, chatter: 0.1, hiss: 0.05, growl: 0.1 },
    zone: { door: 2.4, living: 1.8, food: 1.2, other: 1.2, window: 0.8, litter: 0.5 },
    posture: { tailUp: 2.4, rub: 2.4, stretch: 1.4, knead: 1.2, stare: 1.3, sit: 1.1, crouch: 0.4, earsBack: 0.3, hissFace: 0.1, tailPuff: 0.2, tailSwish: 0.9 },
    time: { dawn: 1.0, morning: 1.1, afternoon: 1.0, evening: 1.25, night: 0.95 },
  },
  content: {
    id: 'content', emoji: '😌', label: '편안하고 기분 좋아요', short: '편안·만족',
    desc: '식빵 자세로 엎드리거나 꾹꾹이를 하며 골골송을 내는, 평온하고 만족스러운 상태예요.',
    prior: 0.12,
    sound: { closed: 2.9, vowel: 0.9, open: 0.2 },
    subtype: { purr: 2.9, trill: 1.4, moan: 0.75, meow: 0.7, squeak: 0.5, chatter: 0.15, hiss: 0.05, growl: 0.1 },
    zone: { living: 2.4, window: 1.5, food: 1.2, other: 1.2, door: 0.8, litter: 0.5 },
    posture: { loaf: 2.3, knead: 2.2, stretch: 1.5, rub: 1.5, sit: 1.4, stare: 1.1, tailUp: 1.2, sleep: 1.5, crouch: 0.4, earsBack: 0.3, tailPuff: 0.2, hissFace: 0.1, tailSwish: 0.9, playBow: 1.0 },
    time: { dawn: 0.9, morning: 1.0, afternoon: 1.15, evening: 1.15, night: 1.3 },
  },
  hunting: {
    id: 'hunting', emoji: '🐦', label: '새·벌레를 봤어요 · 사냥 본능', short: '사냥 흥분',
    desc: '창밖의 새나 벌레를 보며 이빨을 딱딱거리는 채터링은 사냥 본능이 흥분된 상태예요.',
    prior: 0.08,
    sound: { open: 3.0, closed: 1.2, vowel: 0.5 },
    subtype: { chatter: 4.2, trill: 1.4, squeak: 1.15, growl: 0.55, hiss: 0.35, meow: 0.6, purr: 0.5, moan: 0.4 },
    zone: { window: 4.6, living: 1.2, other: 1.2, food: 0.7, door: 0.8, litter: 0.5 },
    posture: { stare: 2.4, sit: 1.4, loaf: 1.2, tailSwish: 1.9, crouch: 1.2, pace: 1.3, earsBack: 0.6, tailUp: 0.9, sniff: 1.1 },
    time: { dawn: 1.5, morning: 1.15, afternoon: 1.0, evening: 1.4, night: 1.0 },
  },
  anxious: {
    id: 'anxious', emoji: '😟', label: '긴장돼요 · 조심스러워요', short: '긴장·불안',
    desc: '귀를 뒤로 접고 몸을 웅크리거나 부풀린 채 낮게 우는 것은 불안·경계 상태일 수 있어요.',
    prior: 0.07,
    sound: { open: 2.2, vowel: 1.0, closed: 0.9 },
    subtype: { hiss: 1.8, growl: 1.5, moan: 1.7, meow: 0.8, trill: 0.5, purr: 0.6, chatter: 0.6, squeak: 0.7 },
    zone: { other: 1.7, litter: 1.5, door: 1.3, window: 1.0, living: 0.9, food: 0.8 },
    posture: { earsBack: 3.2, crouch: 2.8, tailPuff: 2.4, hissFace: 2.0, pace: 1.6, tailSwish: 1.3, sniff: 1.1, stare: 1.1, loaf: 0.7, knead: 0.5, tailUp: 0.4, rub: 0.4, stretch: 0.6 },
    time: { dawn: 1.0, morning: 1.0, afternoon: 1.0, evening: 1.05, night: 1.2 },
  },
  defensive: {
    id: 'defensive', emoji: '😾', label: '화났어요 · 물러서 주세요', short: '방어·공격 경고',
    desc: '하악·으르렁과 함께 귀를 접고 꼬리를 부풀리며 이빨을 드러내는 것은 명확한 방어 경고예요.',
    prior: 0.05,
    sound: { open: 3.2, vowel: 0.9, closed: 0.2 },
    subtype: { hiss: 3.2, growl: 3.4, chatter: 0.5, moan: 1.2, meow: 0.55, trill: 0.15, purr: 0.1, squeak: 0.6 },
    zone: { other: 1.5, door: 1.2, litter: 1.2, living: 1.0, window: 0.8, food: 0.7 },
    posture: { hissFace: 4.0, earsBack: 3.0, tailPuff: 2.9, crouch: 2.0, tailSwish: 1.6, stare: 1.3, pace: 1.2, tailUp: 0.3, rub: 0.15, knead: 0.2, loaf: 0.3, stretch: 0.4, playBow: 0.2 },
    time: { dawn: 1.0, morning: 1.0, afternoon: 1.0, evening: 1.0, night: 1.05 },
  },
  pain: {
    id: 'pain', emoji: '🩹', label: '아파요 · 불편해요', short: '통증·불편 가능성',
    desc: '길고 낮은 모안을 반복하거나 몸을 웅크린 채 골골송을 내는 경우, 통증이나 불편을 달래는 소리일 수 있어요.',
    prior: 0.045,
    sound: { vowel: 2.0, closed: 1.25, open: 1.2 },
    subtype: { moan: 3.2, growl: 1.4, purr: 1.3, meow: 1.15, hiss: 1.0, squeak: 0.9, trill: 0.4, chatter: 0.2 },
    zone: { litter: 2.3, other: 1.3, living: 1.2, food: 0.8, door: 0.8, window: 0.6 },
    posture: { crouch: 2.8, earsBack: 2.0, loaf: 1.6, pace: 1.4, sit: 1.0, stretch: 0.75, rub: 0.5, knead: 0.5, tailUp: 0.3, playBow: 0.3, hissFace: 0.7, tailPuff: 0.5 },
    time: { dawn: 1.0, morning: 1.0, afternoon: 1.0, evening: 1.1, night: 1.3 },
  },
  lonely: {
    id: 'lonely', emoji: '🥺', label: '외로워요 · 돌아와 주세요', short: '외로움·분리 불안',
    desc: '혼자 있는 시간이 길 때 문 앞이나 거실에서 길게 야옹·모안을 반복하며 부르는 소리예요.',
    prior: 0.065,
    sound: { vowel: 2.2, closed: 1.1, open: 0.3 },
    subtype: { moan: 2.2, meow: 1.6, squeak: 1.1, trill: 1.2, purr: 0.85, growl: 0.15, hiss: 0.1, chatter: 0.15 },
    zone: { door: 2.2, living: 2.0, window: 1.4, other: 1.3, food: 0.9, litter: 0.6 },
    posture: { pace: 1.8, stare: 1.6, sit: 1.3, loaf: 1.1, knead: 1.2, rub: 1.3, crouch: 0.7, earsBack: 0.6, playBow: 0.7, hissFace: 0.1 },
    time: { dawn: 1.3, morning: 1.0, afternoon: 1.0, evening: 1.1, night: 1.4 },
  },
  litter: {
    id: 'litter', emoji: '🧹', label: '화장실이 불편해요 · 치워 주세요', short: '화장실 요구',
    desc: '화장실 근처에서 서성이거나 울며 냄새를 맡는 것은 화장실 청결이나 배변 불편을 알리는 신호일 수 있어요.',
    prior: 0.05,
    sound: { vowel: 1.6, open: 1.2, closed: 0.8 },
    subtype: { meow: 1.8, moan: 1.5, growl: 0.8, squeak: 1.0, hiss: 0.6, trill: 0.8, purr: 0.5, chatter: 0.15 },
    zone: { litter: 5.2, door: 1.2, other: 1.2, living: 0.9, food: 0.4, window: 0.5 },
    posture: { crouch: 2.2, pace: 1.8, sniff: 1.7, stare: 1.4, sit: 1.0, rub: 0.5, earsBack: 0.9, tailSwish: 1.1, playBow: 0.2, hissFace: 0.2 },
    time: { dawn: 1.05, morning: 1.0, afternoon: 1.0, evening: 1.05, night: 1.1 },
  },
  affection: {
    id: 'affection', emoji: '🤲', label: '쓰다듬어 주세요 · 함께 있고 싶어요', short: '애정·스킨십 요구',
    desc: '몸을 문지르고 꼬리를 세운 채 골골송·트릴을 내며 곁에 붙어 있는 것은 애정 표현이자 스킨십 요청이에요.',
    prior: 0.08,
    sound: { closed: 2.6, vowel: 1.2, open: 0.2 },
    subtype: { purr: 2.6, trill: 1.9, squeak: 1.1, meow: 1.0, moan: 0.5, chatter: 0.1, hiss: 0.05, growl: 0.1 },
    zone: { living: 2.6, food: 1.2, other: 1.3, window: 1.0, door: 1.0, litter: 0.4 },
    posture: { rub: 2.8, tailUp: 2.0, knead: 2.4, loaf: 1.6, stare: 1.4, stretch: 1.6, sit: 1.2, playBow: 1.3, crouch: 0.4, earsBack: 0.3, hissFace: 0.1, tailPuff: 0.2 },
    time: { dawn: 1.0, morning: 1.05, afternoon: 1.0, evening: 1.2, night: 1.1 },
  },
};

export const INTENT_LIST = Object.values(INTENTS);

/* -------------------------------------------------------------------------
 * 소리 특징 → 소리 종류 분류
 * features: audio-analyzer.js 의 analyzeSamples() 반환형
 *  { duration, voicedDuration, rmsDb, pitchMedian, pitchStdSemis, pitchRangeSemis,
 *    harmonicity, zcr, centroid, modRate, modDepth, lowPulseRate, lowPulseDepth,
 *    syllableCount, syllableRate }
 * ----------------------------------------------------------------------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ramp = (v, lo, hi) => clamp((v - lo) / (hi - lo), 0, 1);
const bell = (v, mid, halfWidth) => clamp(1 - Math.abs(v - mid) / halfWidth, 0, 1);

export function classifySound(f) {
  if (!f || !isFinite(f.duration) || f.duration <= 0.02) {
    return {
      subtype: 'unknown', group: 'unknown', label: '소리 판별 불가', subtypeLabel: '소리 판별 불가',
      groupLabel: SOUND_GROUPS.unknown.label, confidence: 0.2, groupProbs: { unknown: 1 }, subtypeProbs: { unknown: 1 },
      cues: ['유효한 소리 구간이 짧아요.'],
    };
  }
  const pitch = f.pitchMedian || 0;
  const harm = f.harmonicity || 0;
  const cent = f.centroid || 0;
  const zcr = f.zcr || 0;
  const dur = f.duration || 0;
  const modR = f.modRate || 0;
  const modD = f.modDepth || 0;
  const lpR = f.lowPulseRate || 0;
  const lpD = f.lowPulseDepth || 0;
  const range = f.pitchRangeSemis || 0;

  const s = {};

  // 하악: 조화음 거의 없음 + 높은 영교차율/밝은 스펙트럼 + 숨소리 길이
  s.hiss =
    1.6 * ramp(0.42 - harm, 0, 0.3) +
    1.2 * ramp(zcr, 0.14, 0.3) +
    1.0 * ramp(cent, 2800, 5500) +
    0.5 * ramp(dur, 0.25, 0.6) -
    0.7 * ramp(harm, 0.5, 0.8);

  // 으르렁: 낮은 기본음 + 거친 조화음 + 중간 길이
  s.growl =
    1.5 * ramp(320 - pitch, 0, 170) * (pitch > 0 ? 1 : 0.3) +
    1.0 * ramp(0.8 - harm, 0, 0.35) +
    0.8 * ramp(harm, 0.35, 0.6) +
    0.5 * ramp(2400 - cent, 0, 1200) +
    0.6 * ramp(dur, 0.35, 0.8) +
    0.45 * ramp(1200 - cent, 0, 800) -
    0.9 * ramp(harm, 0.8, 0.96) -
    0.6 * ramp(cent, 3000, 5000) -
    0.8 * ramp(dur, 1.0, 1.8);

  // 골골송: 18~35Hz의 규칙적인 저주파 울림 + 중간 이상 길이 + 부드러운 스펙트럼
  s.purr =
    1.8 * ramp(lpD, 0.18, 0.5) * (bell(lpR, 26, 11) + (bell(modR, 26, 10) * 0.6)) * 0.6 +
    1.2 * ramp(lpD, 0.15, 0.45) * ramp(dur, 0.7, 1.4) +
    0.9 * ramp(dur, 1.2, 2.4) +
    0.7 * ramp(2600 - cent, 0, 1000) +
    0.5 * ramp(0.6 - harm, 0, 0.3) -
    0.8 * ramp(harm, 0.75, 0.95) -
    0.9 * ramp(pitch, 300, 500) -
    0.9 * ramp(cent, 3600, 5000);

  // 트릴: 15~35Hz 굴림 + 조화음 있는 중간 높이 + 짧음(0.25~1.2초)
  s.trill =
    1.5 * ramp(modD, 0.18, 0.45) * bell(modR, 24, 11) +
    1.1 * ramp(harm, 0.4, 0.7) +
    0.9 * ramp(pitch, 200, 350) * ramp(900 - pitch, 0, 300) +
    0.7 * bell(dur, 0.55, 0.5) -
    0.9 * ramp(range, 4, 7) -
    1.0 * ramp(cent, 3200, 5000);

  // 채터링: 빠른 딱딱거림 + 높은 음/밝은 소리 + 여러 음절 + 짧은 지속
  s.chatter =
    1.4 * ramp(modD, 0.16, 0.45) * bell(modR, 26, 11) +
    1.0 * ramp(pitch, 600, 950) +
    0.7 * ramp(cent, 2000, 3600) +
    0.9 * ramp(f.syllableRate || 0, 3.5, 7) +
    0.7 * ramp((f.syllableCount || 1) - 1, 0, 3) +
    0.4 * ramp(range, 3, 6) -
    0.5 * ramp(harm, 0.85, 0.97) -
    1.1 * ramp(dur, 0.9, 1.7);

  // 야옹: 조화음 뚜렷 + 300~950Hz + 음정 굴곡 + 0.25초 이상, 음절이 여럿이면 감점
  s.meow =
    1.4 * ramp(harm, 0.55, 0.82) +
    1.2 * ramp(pitch, 300, 450) * ramp(1050 - pitch, 0, 300) +
    1.0 * ramp(range, 1.5, 4) +
    0.8 * bell(dur, 0.55, 0.55) +
    0.5 * ramp(cent, 800, 1800) -
    0.9 * ramp(dur, 1.2, 2.0) -
    1.0 * ramp(modD, 0.3, 0.5) -
    0.5 * ramp(pitch, 1000, 1400) -
    1.0 * ramp(f.syllableRate || 0, 2.5, 5) -
    0.8 * ramp((f.syllableCount || 1) - 1, 1, 4);

  // 스퀴크: 0.25초 이하 + 높은 음 + 조화음
  s.squeak =
    1.4 * ramp(0.28 - dur, 0, 0.2) +
    1.2 * ramp(pitch, 750, 1000) +
    0.8 * ramp(harm, 0.45, 0.7) -
    0.5 * ramp(dur, 0.35, 0.6);

  // 모안: 길게(>0.9초) + 낮은~중간 음 + 굴곡 적음 + 조화음
  s.moan =
    1.4 * ramp(dur, 0.9, 1.6) +
    1.1 * ramp(520 - pitch, 0, 220) * (pitch > 0 ? 1 : 0.3) +
    0.8 * ramp(harm, 0.45, 0.75) +
    0.6 * ramp(3.5 - range, 0, 2.5) -
    0.8 * ramp(range, 4, 6.5) -
    0.9 * ramp(modD, 0.3, 0.5);

  // 확률화 (소프트맥스, 온도 0.28)
  const keys = Object.keys(s);
  const maxS = Math.max(...keys.map(k => s[k]));
  const temp = 0.28;
  let expSum = 0;
  const expS = {};
  for (const k of keys) { expS[k] = Math.exp((s[k] - maxS) / temp); expSum += expS[k]; }
  const subtypeProbs = {};
  for (const k of keys) subtypeProbs[k] = expS[k] / expSum;

  let best = keys[0];
  for (const k of keys) if (s[k] > s[best]) best = k;

  // 너무 약한 신호면 판별 불가 처리
  if (maxS < 0.9) {
    best = 'unknown';
  }

  const groupProbs = {};
  for (const k of keys) {
    const g = SOUND_TYPES[k].group;
    groupProbs[g] = (groupProbs[g] || 0) + subtypeProbs[k];
  }
  if (best === 'unknown') groupProbs.unknown = 1;

  const t = SOUND_TYPES[best];
  const cues = buildSoundCues(best, f);
  const conf = best === 'unknown' ? 0.35 : clamp(subtypeProbs[best] * (0.55 + 0.45 * ramp(maxS, 0.9, 3.2)), 0.3, 0.95);

  return {
    subtype: t.subtype,
    group: t.group,
    subtypeLabel: t.label,
    groupLabel: SOUND_GROUPS[t.group].label,
    label: t.label,
    confidence: Math.round(conf * 100),
    subtypeProbs,
    groupProbs,
    cues,
    score: maxS,
  };
}

export function buildSoundCues(subtype, f) {
  if (subtype === 'unknown' || !f) return ['소리 특징이 뚜렷하지 않아요.'];
  const cues = [];
  const dur = f.duration || 0;
  const pitch = f.pitchMedian || 0;
  cues.push(`길이 약 ${dur.toFixed(2)}초 · 세기 약 ${Math.round(f.rmsDb || -99)}dB`);
  if (pitch > 0) cues.push(`대표 기본음 약 ${Math.round(pitch)}Hz (음정 변화 ${(f.pitchRangeSemis || 0).toFixed(1)}반음)`);
  cues.push(`조화음(울림) ${Math.round((f.harmonicity || 0) * 100)}% · 밝기 ${Math.round(f.centroid || 0)}Hz`);
  if (subtype === 'purr' || subtype === 'trill' || subtype === 'chatter') {
    const rate = subtype === 'purr' ? (f.lowPulseRate || 0) : (f.modRate || 0);
    cues.push(`${Math.round(rate)}Hz 규칙적 굴림(맥동)이 감지됐어요`);
  }
  if (subtype === 'meow') cues.push('기본음이 부드럽게 오르내려 전형적인 야옹 굴곡을 보여요');
  if (subtype === 'hiss') cues.push('조화음이 거의 없고 거친 숨소리 성분이 높아요');
  if (subtype === 'moan') cues.push('길고 낮게 끄는 소리로, 요구보다 불편·외로움 쪽 단서예요');
  if (subtype === 'chatter') cues.push(`짧은 음절이 빠르게 반복돼요 (${f.syllableCount || 1}음절)`);
  return cues;
}

/* -------------------------------------------------------------------------
 * 소리 단서가 없을 때(사진·소리 없는 영상·판별 불가)의 기본 분포
 * ----------------------------------------------------------------------- */
const NO_SOUND_GROUP = { vowel: 0.4, closed: 0.3, open: 0.2, unknown: 0.1 };

/* -------------------------------------------------------------------------
 * 우리 고양이 사전 매칭
 *  key = "zone|subtype|postureSig"
 * ----------------------------------------------------------------------- */
export function postureSignature(postures = []) {
  return postures.length ? [...postures].sort().join(',') : 'none';
}
export function dictKeyFor(zone, subtype, postures) {
  return `${zone || 'other'}|${subtype || 'unknown'}|${postureSignature(postures)}`;
}

function dictEvidenceFor(dict, zone, subtype, postures) {
  if (!dict) return { exact: null, coarse: [], boost: {} };
  const exactKey = dictKeyFor(zone, subtype, postures);
  const exact = dict[exactKey] || null;
  const coarse = [];
  for (const [k, v] of Object.entries(dict)) {
    if (k === exactKey) continue;
    const [z, st] = k.split('|');
    if (z === (zone || 'other') && st === (subtype || 'unknown') && v && v.count > 0) coarse.push({ key: k, entry: v });
  }
  return { exact, coarse, exactKey };
}

/* -------------------------------------------------------------------------
 * 메인 추론: 상황·자세·소리·시간·사전 결합
 * ----------------------------------------------------------------------- */
export function inferIntent({ zone = 'other', postures = [], date = new Date(), sound = null, dict = {}, profile = null } = {}) {
  const tb = timeBucket(date);
  const tLabel = tb.id;
  const group = sound && sound.group && sound.group !== 'unknown' ? sound.group : 'unknown';
  const subtype = sound && sound.subtype && sound.subtype !== 'unknown' ? sound.subtype : 'unknown';

  const evidence = dictEvidenceFor(dict, zone, subtype, postures);
  const dictBoost = {};
  const dictNotes = [];

  if (evidence.exact) {
    const e = evidence.exact;
    for (const [id, raw] of Object.entries(e.intents || {})) {
      // 피드백으로 확인된 기록을 더 신뢰. 로짓 보정은 소프트맥스 온도(1.25)만큼 키워
      // 사전이 실제 확률에 체감될 수 있게 한다.
      const w = (e.verified || 0) >= 1 ? raw : raw * 0.8;
      if (w > 0) dictBoost[id] = (dictBoost[id] || 0) + Math.log(1 + 1.15 * w) * 1.25;
    }
  }
  for (const c of evidence.coarse) {
    const e = c.entry;
    for (const [id, raw] of Object.entries(e.intents || {})) {
      const w = (e.verified || 0) >= 1 ? raw : raw * 0.5;
      if (w > 0) dictBoost[id] = (dictBoost[id] || 0) + 0.4 * Math.log(1 + 1.0 * w) * 1.25;
    }
  }

  const scores = {};
  const factors = {};
  for (const intent of INTENT_LIST) {
    const l1 = Math.log(intent.prior || 0.05);
    const gW = intent.sound?.[group] ?? (group === 'unknown' ? 1 : 0.7);
    const stW = subtype !== 'unknown' ? (intent.subtype?.[subtype] ?? 1) : 1;
    const zW = intent.zone?.[zone] ?? 1;
    let pLog = 0;
    const pUsed = [];
    for (const p of postures) {
      const w = intent.posture?.[p] ?? 1;
      if (w !== 1) { pLog += Math.log(w) * 0.85; pUsed.push({ id: p, w }); }
    }
    const tW = intent.time?.[tLabel] ?? 1;
    const dBoost = dictBoost[intent.id] || 0;

    scores[intent.id] = l1 + Math.log(gW) + Math.log(stW) + Math.log(zW) + pLog + Math.log(tW) + dBoost;
    factors[intent.id] = { group: gW, subtype: stW, zone: zW, postures: pUsed, time: tW, dict: dBoost };
  }

  // 소프트맥스 (온도 1.25 → 과신하지 않게)
  const temp = 1.25;
  const maxScore = Math.max(...Object.values(scores));
  let sum = 0;
  const exps = {};
  for (const [id, sc] of Object.entries(scores)) { exps[id] = Math.exp((sc - maxScore) / temp); sum += exps[id]; }
  const ranked = INTENT_LIST.map(intent => ({
    ...intent,
    prob: exps[intent.id] / sum,
    score: scores[intent.id],
  })).sort((a, b) => b.prob - a.prob);

  // 확률 보정: 상위가 너무 낮거나 100%에 가깝게 나오지 않도록
  const top1 = ranked[0];
  const top2 = ranked[1];
  top1.prob = clamp(top1.prob, 0.16, 0.93);
  top2.prob = clamp(top2.prob, 0.05, 0.9);
  if (top2.prob >= top1.prob) top2.prob = Math.max(0.05, top1.prob * 0.75);

  const facts = factors[top1.id];
  const reasoning = [];

  // 1) 소리
  if (sound && subtype !== 'unknown') {
    const gInfo = SOUND_GROUPS[group];
    reasoning.push({
      icon: '🔊',
      title: '소리',
      text: `${gInfo.label} · ${sound.subtypeLabel || SOUND_TYPES[subtype].label} (판별 신뢰 ${sound.confidence || 0}%)${sound.source === 'sample' ? ' · 샘플 특징' : ''}`,
      detail: (sound.cues || []).join(' / '),
    });
  } else if (sound === null) {
    reasoning.push({ icon: '🔈', title: '소리', text: '소리 정보 없이 상황·자세·사전만으로 추정했어요.', detail: '짧은 영상이나 소리를 함께 올리면 정확도가 올라가요.' });
  } else {
    reasoning.push({ icon: '🔈', title: '소리', text: '소리 특징이 뚜렷하지 않아 상황·자세 쪽으로 무게를 뒀어요.', detail: '' });
  }

  // 2) 장소
  const zoneObj = ZONES.find(z => z.id === zone) || ZONES[ZONES.length - 1];
  if (zone && zone !== 'other') {
    const w = facts.zone;
    const dir = w > 1.15 ? '가능성을 높였어요' : (w < 0.85 ? '가능성을 낮췄어요' : '큰 영향은 없었어요');
    reasoning.push({ icon: '📍', title: '상황', text: `${zoneObj.emoji} ${zoneObj.label} → '${top1.label}' ${dir}${w !== 1 ? ` (×${w.toFixed(1)})` : ''}` });
  } else {
    reasoning.push({ icon: '📍', title: '상황', text: '장소를 고르지 않아 상황 단서는 크게 반영하지 않았어요.' });
  }

  // 3) 자세
  if (postures.length) {
    const used = facts.postures.filter(p => Math.abs(p.w - 1) > 0.01);
    const pMap = Object.fromEntries(POSTURES.map(p => [p.id, p.label]));
    if (used.length) {
      const parts = used.slice(0, 4).map(p => `${pMap[p.id] || p.id}${p.w > 1 ? ` (×${p.w.toFixed(1)})` : ` (×${p.w.toFixed(2)} 반대)`}`);
      reasoning.push({ icon: '🐈', title: '자세·행동', text: parts.join(', '), detail: `'${top1.label}' 기준 가중치예요.` });
    } else {
      reasoning.push({ icon: '🐈', title: '자세·행동', text: '선택한 자세는 이 뜻을 뚜렷하게 밀거나 당기지 않았어요.' });
    }
  } else {
    reasoning.push({ icon: '🐈', title: '자세·행동', text: '자세를 고르지 않아 소리·상황 중심으로 추정했어요.' });
  }

  // 4) 시간대
  if (facts.time !== 1) {
    reasoning.push({ icon: '🕒', title: '시간대', text: `${tb.label} → ${tb.note}${facts.time > 1.05 ? ` ('${top1.short}' 쪽에 약간 더 무게, ×${facts.time.toFixed(2)})` : ''}` });
  }

  // 5) 우리 고양이 사전
  let dictHit = null;
  if (evidence.exact || evidence.coarse.length) {
    const e = evidence.exact || evidence.coarse[0].entry;
    const bestIntentId = Object.entries(e.intents || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    const bestIntent = bestIntentId ? INTENTS[bestIntentId] : null;
    if (bestIntent) {
      dictHit = { key: evidence.exactKey, intentId: bestIntentId, count: e.count, verified: e.verified, matched: !!evidence.exact };
      reasoning.push({
        icon: '📖',
        title: '우리 고양이 사전',
        text: `비슷한 상황(${zoneObj.label} · ${SOUND_TYPES[subtype]?.label || '소리 미상'} · ${postureSummary(postures)})에서 '${bestIntent.short}'을(를) ${e.count}회 기록했어요 (그중 맞아요 확인 ${e.verified}회).`,
        detail: (dictBoost[top1.id] || 0) > 0.02 ? `'${top1.label}' 추정에 힘을 보탰어요 (+${Math.round((1 - Math.exp(-(dictBoost[top1.id] || 0))) * 100)}%).` : '',
      });
    }
  }

  if (top1.prob < 0.32) {
    reasoning.push({ icon: '💡', title: '참고', text: '단서가 적어 확신도가 낮은 편이에요. 장소·자세를 고르거나 짧게 녹음해 다시 분석해 보세요.' });
  }

  // 주의 문구
  const cautions = buildCautions(top1.id, { zone, postures, sound, subtype, group });

  return {
    zone, postures, timeBucket: tb,
    sound: sound ? { ...sound, group, subtype } : null,
    top1: publicIntent(top1), top2: publicIntent(top2), ranked: ranked.slice(0, 5).map(r => ({ ...publicIntent(r) })),
    reasoning, cautions,
    dictKey: dictKeyFor(zone, subtype, postures),
    dictHit,
    source: 'base',
    sourceLabel: '기본 행동학 + 내 고양이 사전',
    date: date.toISOString(),
  };
}

function publicIntent(i) {
  return {
    id: i.id, emoji: i.emoji, label: i.label, short: i.short, desc: i.desc, summary: i.desc,
    prob: Math.round(i.prob * 100),
  };
}

export function postureSummary(postures = [], max = 2) {
  if (!postures.length) return '자세 미선택';
  const map = Object.fromEntries(POSTURES.map(p => [p.id, p.label]));
  const names = postures.slice(0, max).map(p => map[p] || p);
  return names.join('·') + (postures.length > max ? ` 외 ${postures.length - max}` : '');
}

function buildCautions(intentId, { zone, postures, sound, subtype, group }) {
  const out = [];
  const p = new Set(postures || []);
  const softPosture = p.has('crouch') || p.has('earsBack') || p.has('loaf');

  if (intentId === 'pain') {
    out.push('골골송·모안은 통증이나 불편을 달래기 위해 나오기도 해요. 몸을 웅크리고 숨거나, 밥·물을 거부하거나, 화장실에서 힘들어하면 수의사 상담을 권해요.');
  } else if (intentId === 'content' && (subtype === 'purr' || subtype === 'moan') && softPosture) {
    out.push('기분 좋은 골골송일 수도 있지만, 몸을 웅크린 채 낮게 울면 통증·불안 가능성도 있어요. 평소와 다르면 살펴보세요.');
  } else if (intentId === 'defensive' || intentId === 'anxious') {
    out.push('하악·으르렁은 두려움이나 방어 반응이에요. 다가가거나 안지 않으려고 마세요. 거리를 두고 도망칠 곳(숨을 곳)을 만들어 주세요.');
  } else if (intentId === 'litter' || zone === 'litter') {
    out.push('화장실 근처에서 자주 울거나 배뇨가 힘들어 보이면, 특히 수컷 고양이는 소변길 막힘(요폐)일 수 있어 바로 병원에 상담하세요.');
  } else if (intentId === 'hunting') {
    out.push('채터링은 사냥 흥분이라 건강 신호는 대체로 정상이에요. 창밖 먹이를 보고 있다면 놀이(깃대놀이)로 흥분을 풀어 주세요.');
  } else if ((subtype === 'moan' || subtype === 'growl') && durationCaution(sound)) {
    out.push('낮고 긴 울음이 반복된다면 경계·통증·배뇨 불편 등 여러 원인이 있을 수 있어요. 24시간 넘게 이어지면 살펴보세요.');
  }
  return out;
}
function durationCaution(sound) {
  return sound && sound.features && (sound.features.duration || 0) > 1.2;
}

/* -------------------------------------------------------------------------
 * 우리 고양이 사전 업데이트 헬퍼 (app.js에서 호출)
 * ----------------------------------------------------------------------- */
export function applyFeedback(dict, { zone, subtype, postures, intentId, agree, topIntentId }) {
  const key = dictKeyFor(zone, subtype, postures);
  const now = Date.now();
  const entry = dict[key] || (dict[key] = {
    zone: zone || 'other', subtype: subtype || 'unknown', postures: [...(postures || [])],
    count: 0, verified: 0, intents: {}, firstSeen: now, lastSeen: now,
  });
  entry.count += 1;
  entry.lastSeen = now;
  if (agree) {
    entry.intents[intentId] = (entry.intents[intentId] || 0) + 1;
    entry.verified += 1;
  } else {
    // 정정은 강한 증거: 사용자가 직접 고른 뜻이 다음 같은 상황에서 우선하도록 반영
    entry.intents[intentId] = (entry.intents[intentId] || 0) + 3;
    if (topIntentId && !entry.intents[topIntentId]) entry.intents[topIntentId] = 0.0001; // 약하게 존재 표시
  }
  entry.confidence = dictionaryConfidence(entry);
  return entry;
}

export function savePatternWithoutFeedback(dict, { zone, subtype, postures, intentId }) {
  const key = dictKeyFor(zone, subtype, postures);
  const now = Date.now();
  const entry = dict[key] || (dict[key] = {
    zone: zone || 'other', subtype: subtype || 'unknown', postures: [...(postures || [])],
    count: 0, verified: 0, intents: {}, firstSeen: now, lastSeen: now,
  });
  const exists = Object.keys(entry.intents).includes(intentId);
  if (!exists) entry.intents[intentId] = 0.4;
  entry.count += 1;
  entry.lastSeen = now;
  entry.confidence = dictionaryConfidence(entry);
  return entry;
}

export function dictionaryConfidence(entry) {
  const intentVals = Object.entries(entry.intents || {}).filter(([, v]) => v >= 0.01);
  if (!intentVals.length) return 20;
  const total = intentVals.reduce((a, [, v]) => a + v, 0);
  const top = Math.max(...intentVals.map(([, v]) => v));
  const purity = top / total;
  const w = (entry.verified || 0) * 1.5 + Math.max(0, (entry.count || 0) - (entry.verified || 0)) * 0.35;
  const growth = 1 - Math.exp(-w / 1.6);
  return Math.round(clamp(26 + 70 * growth * purity, 15, 96));
}

export function topIntentOfEntry(entry) {
  const entries = Object.entries(entry.intents || {}).filter(([, v]) => v > 0.01).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return null;
  return { id: entries[0][0], weight: entries[0][1] };
}

/* -------------------------------------------------------------------------
 * 샘플(가상) 관찰 케이스 — 실제 마이크 없이도 전체 흐름 체험 / 데모 관찰용
 * features 는 audio-analyzer 의 analyzeSamples() 결과 형식과 동일
 * ----------------------------------------------------------------------- */
export const SAMPLE_CASES = [
  {
    id: 'sample-food', name: '밥그릇 앞 짧은 야옹', emoji: '🍽️', blurb: '밥그릇 앞 · 짧은 야옹',
    zone: 'food', postures: ['stare', 'tailUp', 'rub'], durationSec: 3,
    features: {
      duration: 0.58, voicedDuration: 0.4, rmsDb: -18, pitchMedian: 610, pitchStdSemis: 1.6, pitchRangeSemis: 4.2,
      harmonicity: 0.82, zcr: 0.07, centroid: 1900, modRate: 6, modDepth: 0.12,
      lowPulseRate: 8, lowPulseDepth: 0.1, syllableCount: 1, syllableRate: 1.7,
    },
    expectSubtype: 'meow',
  },
  {
    id: 'sample-trill', name: '현관 앞 트릴 인사', emoji: '🚪', blurb: '현관 앞 · 트릴(brrrp)',
    zone: 'door', postures: ['tailUp', 'rub'], durationSec: 2,
    features: {
      duration: 0.55, voicedDuration: 0.45, rmsDb: -20, pitchMedian: 480, pitchStdSemis: 1.0, pitchRangeSemis: 2.4,
      harmonicity: 0.72, zcr: 0.08, centroid: 1500, modRate: 23, modDepth: 0.5,
      lowPulseRate: 23, lowPulseDepth: 0.34, syllableCount: 1, syllableRate: 1.8,
    },
    expectSubtype: 'trill',
  },
  {
    id: 'sample-chatter', name: '창가 채터링', emoji: '🐦', blurb: '창가 · 새 보고 채터링',
    zone: 'window', postures: ['stare', 'tailSwish'], durationSec: 4,
    features: {
      duration: 0.9, voicedDuration: 0.75, rmsDb: -19, pitchMedian: 1150, pitchStdSemis: 2.0, pitchRangeSemis: 6.0,
      harmonicity: 0.55, zcr: 0.12, centroid: 3200, modRate: 26, modDepth: 0.5,
      lowPulseRate: 26, lowPulseDepth: 0.32, syllableCount: 6, syllableRate: 7.2,
    },
    expectSubtype: 'chatter',
  },
  {
    id: 'sample-purr', name: '소파 위 골골송', emoji: '😽', blurb: '거실 소파 · 골골송',
    zone: 'living', postures: ['loaf', 'knead'], durationSec: 8,
    features: {
      duration: 2.4, voicedDuration: 2.3, rmsDb: -24, pitchMedian: 120, pitchStdSemis: 0.6, pitchRangeSemis: 1.0,
      harmonicity: 0.44, zcr: 0.05, centroid: 850, modRate: 26, modDepth: 0.52,
      lowPulseRate: 26, lowPulseDepth: 0.56, syllableCount: 1, syllableRate: 0.4,
    },
    expectSubtype: 'purr',
  },
  {
    id: 'sample-moan', name: '화장실 앞 낮은 모안', emoji: '🧹', blurb: '화장실 · 길고 낮은 울음',
    zone: 'litter', postures: ['crouch', 'pace', 'earsBack'], durationSec: 5,
    features: {
      duration: 1.6, voicedDuration: 1.5, rmsDb: -21, pitchMedian: 370, pitchStdSemis: 0.9, pitchRangeSemis: 2.0,
      harmonicity: 0.7, zcr: 0.06, centroid: 1100, modRate: 4, modDepth: 0.08,
      lowPulseRate: 6, lowPulseDepth: 0.12, syllableCount: 1, syllableRate: 0.6,
    },
    expectSubtype: 'moan',
  },
  {
    id: 'sample-hiss', name: '낯선 사람 앞 하악', emoji: '😾', blurb: '기타 · 하악 경고',
    zone: 'other', postures: ['earsBack', 'hissFace', 'tailPuff'], durationSec: 3,
    features: {
      duration: 0.8, voicedDuration: 0.7, rmsDb: -16, pitchMedian: 0, pitchStdSemis: 0, pitchRangeSemis: 0,
      harmonicity: 0.18, zcr: 0.34, centroid: 5200, modRate: 20, modDepth: 0.24,
      lowPulseRate: 20, lowPulseDepth: 0.2, syllableCount: 2, syllableRate: 2.5,
    },
    expectSubtype: 'hiss',
  },
];

/** 샘플의 features 로 가상 sound 객체 생성 */
export function soundFromSample(sample) {
  const c = classifySound(sample.features);
  return { ...c, source: 'sample', features: sample.features, sampleId: sample.id };
}
