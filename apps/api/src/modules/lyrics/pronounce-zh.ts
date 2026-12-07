// 가사 발음 자동 생성: 중국어(보통화) 가사 → 한글 발음 (예: 我爱你 → 워 아이 니, 月亮 → 웨 량).
// 1) pinyin-pro 로 한자를 병음으로 (다음자는 낱말 단위로 골라 준다: 银行 yin hang / 行走 xing zou)
// 2) 병음을 국립국어원 외래어 표기법(중국어 주음 부호와 한글 대조표)에 따라 한글로
//    - z ㅉ, c ㅊ, s ㅆ / zh ㅈ, ch ㅊ, sh ㅅ / j ㅈ, q ㅊ, x ㅅ
//    - ㅈ·ㅉ·ㅊ 뒤의 ㅑㅕㅖㅛㅠ 는 ㅏㅓㅔㅗㅜ 로 (jia 자, jiu 주, jian 젠) — 한글 맞춤법과 같은 규칙
//    - 글자(음절)마다 띄어 쓴다 (중국어 가사 발음 표기에서 흔한 방식)
// 성조는 적지 않는다. 다음자 선택이 문맥상 틀릴 수 있어 편집기에서는 "채운 뒤 고쳐 쓰는" 용도다.

import { pinyin } from 'pinyin-pro';

// 초성 (한글 조합 번호): ㄱ0 ㄴ2 ㄷ3 ㄹ5 ㅁ6 ㅂ7 ㅅ9 ㅆ10 ㅇ11 ㅈ12 ㅉ13 ㅊ14 ㅋ15 ㅌ16 ㅍ17 ㅎ18
const INITIAL: Record<string, number> = {
  b: 7, p: 17, m: 6, f: 17, d: 3, t: 16, n: 2, l: 5, g: 0, k: 15, h: 18,
  j: 12, q: 14, x: 9, zh: 12, ch: 14, sh: 9, r: 5, z: 13, c: 14, s: 10
};
// 중성: ㅏ0 ㅐ1 ㅑ2 ㅓ4 ㅔ5 ㅕ6 ㅖ7 ㅗ8 ㅘ9 ㅚ11 ㅛ12 ㅜ13 ㅝ14 ㅞ15 ㅟ16 ㅠ17 ㅡ18 ㅣ20
// 종성: ㄴ4 ㄹ8 ㅇ21
type Final = [jung: number, jong?: number, tail?: string];
const FINAL: Record<string, Final> = {
  a: [0], o: [8], e: [4], ai: [0, 0, '이'], ei: [5, 0, '이'], ao: [0, 0, '오'], ou: [4, 0, '우'],
  an: [0, 4], en: [4, 4], ang: [0, 21], eng: [4, 21], er: [4, 8], ong: [13, 21],
  i: [20], ia: [2], iao: [2, 0, '오'], ie: [7], iu: [17], ian: [7, 4], in: [20, 4], iang: [2, 21], ing: [20, 21], iong: [17, 21],
  u: [13], ua: [9], uo: [14], uai: [9, 0, '이'], ui: [13, 0, '이'], uan: [9, 4], un: [13, 4], uang: [9, 21], ueng: [14, 21],
  v: [16], ve: [15], van: [16, 0, '안'], vn: [16, 4]
};
/** 홀로 쓰일 때(초성 없음)만 다른 꼴: wei 웨이, wen 원, weng 웡 */
const ALONE: Record<string, Final> = { ui: [15, 0, '이'], un: [14, 4] };
/** y·w 로 시작하는 표기를 기본 운모로 */
const Y_W: Record<string, string> = {
  yi: 'i', ya: 'ia', yo: 'o', ye: 'ie', yao: 'iao', you: 'iu', yan: 'ian', yin: 'in', yang: 'iang', ying: 'ing', yong: 'iong',
  yu: 'v', yue: 've', yuan: 'van', yun: 'vn',
  wu: 'u', wa: 'ua', wo: 'uo', wai: 'uai', wei: 'ui', wan: 'uan', wen: 'un', wang: 'uang', weng: 'ueng'
};
/** ㅈ·ㅉ·ㅊ 뒤 이중모음 → 단모음 */
const PALATAL_SIMPLIFY: Record<number, number> = { 2: 0, 3: 1, 6: 4, 7: 5, 12: 8, 17: 13 };
/** zh ch sh r z c s 뒤의 i 는 ㅡ (zhi 즈, si 쓰) */
const BUZZ = new Set(['zh', 'ch', 'sh', 'r', 'z', 'c', 's']);

const compose = (cho: number, jung: number, jong = 0) => String.fromCharCode(0xac00 + (cho * 21 + jung) * 28 + jong);

/** 병음 한 음절(성조 없음, ü 는 v) → 한글. 알 수 없으면 그대로 */
export function pinyinSyllableToHangul(raw: string): string {
  const syl = raw.toLowerCase().replace(/ü/g, 'v');
  let initial = '';
  let final = syl;
  if (Y_W[syl]) final = Y_W[syl];
  else {
    const m = /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])(.+)$/.exec(syl);
    if (m) {
      initial = m[1]!;
      final = m[2]!;
    }
  }
  // j q x 뒤의 u 는 ü (ju 쥐, xue 쉐, quan 취안, jun 쥔)
  if ((initial === 'j' || initial === 'q' || initial === 'x') && final.startsWith('u')) final = 'v' + final.slice(1);
  if (initial === '' && (syl.startsWith('w') || syl.startsWith('y')) === false && !FINAL[final]) return raw;

  let f: Final | undefined = initial === '' && syl.startsWith('w') && ALONE[final] ? ALONE[final] : FINAL[final];
  if (final === 'i' && BUZZ.has(initial)) f = [18];
  if (!f) return raw;
  const cho = initial ? INITIAL[initial]! : 11;
  let [jung, jong = 0, tail = ''] = f;
  if (cho === 12 || cho === 13 || cho === 14) jung = PALATAL_SIMPLIFY[jung] ?? jung;
  return compose(cho, jung, jong) + tail;
}

const HAN = /\p{Script=Han}/u;
/** 한자(중국어)가 들어 있는가 */
export const hasChinese = (s: string) => HAN.test(s);

/** 중국어 한 줄 → 한글 발음 (글자마다 띄어 씀). 한자가 없으면 빈 문자열 */
export function chineseToHangul(text: string): string {
  if (!hasChinese(text)) return '';
  const parts = pinyin(text, { toneType: 'none', type: 'array', v: true, nonZh: 'consecutive' }) as string[];
  const out: string[] = [];
  for (const p of parts) {
    if (/^[a-zv]+$/i.test(p) && p.length <= 6) out.push(pinyinSyllableToHangul(p));
    else {
      // 한자가 아닌 부분(영어·문장부호)은 그대로. 중국어 문장부호는 공백으로
      const kept = p.replace(/[，。！？、；：「」『』（）《》…—～·]/g, ' ').trim();
      if (kept) out.push(kept);
    }
  }
  return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}
