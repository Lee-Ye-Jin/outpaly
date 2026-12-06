// 가사 발음 자동 생성: 일본어 가사 → 한글 발음 (예: 真面目に見つめた → 마지메니 미츠메타).
// 1) 형태소 분석기(kuromoji)로 한자의 실제 읽기를 얻는다. 조사 は·を·へ 는 소리 나는 대로(와·오·에), 장음은 ー
// 2) 가타카나를 한글로 바꾼다 (가사 발음 표기에서 흔히 쓰는 방식: カ=카, ツ=츠, ン=ㄴ 받침, ッ=ㅅ 받침, 장음 생략)
// 3) 말 덩어리(문절) 단위로 띄어 쓴다 (조사·조동사 뒤에 내용어가 오면 띄움)
// 한자 읽기는 문맥에 따라 틀릴 수 있어서 편집기에서는 "채운 뒤 고쳐 쓰는" 용도로 쓴다.

import { createRequire } from 'node:module';
import path from 'node:path';
import kuromoji from 'kuromoji';

// ---------- 가타카나 → 한글 ----------

// 초성 (한글 조합용 번호): ㄱ0 ㄲ1 ㄴ2 ㄷ3 ㄸ4 ㄹ5 ㅁ6 ㅂ7 ㅃ8 ㅅ9 ㅆ10 ㅇ11 ㅈ12 ㅉ13 ㅊ14 ㅋ15 ㅌ16 ㅍ17 ㅎ18
// 중성: ㅏ0 ㅐ1 ㅑ2 ㅒ3 ㅓ4 ㅔ5 ㅕ6 ㅖ7 ㅗ8 ㅘ9 ㅙ10 ㅚ11 ㅛ12 ㅜ13 ㅝ14 ㅞ15 ㅟ16 ㅠ17 ㅡ18 ㅢ19 ㅣ20
const A = 0, I = 20, U = 13, E = 5, O = 8, EU = 18;
type Syl = [cho: number, jung: number];
const row = (cho: number, kana: string, vowels: number[] = [A, I, U, E, O]): Record<string, Syl> =>
  Object.fromEntries([...kana].map((k, i) => [k, [cho, vowels[i]!] as Syl]));

const KANA: Record<string, Syl> = {
  ...row(11, 'アイウエオ'),
  ...row(15, 'カキクケコ'),
  ...row(0, 'ガギグゲゴ'),
  ...row(9, 'サシスセソ', [A, I, EU, E, O]),
  ...row(12, 'ザジズゼゾ', [A, I, EU, E, O]),
  ...row(16, 'タテト', [A, E, O]),
  チ: [14, I],
  ツ: [14, EU],
  ...row(3, 'ダデド', [A, E, O]),
  ヂ: [12, I],
  ヅ: [12, EU],
  ...row(2, 'ナニヌネノ'),
  ...row(18, 'ハヒフヘホ'),
  ...row(7, 'バビブベボ'),
  ...row(17, 'パピプペポ'),
  ...row(6, 'マミムメモ'),
  ヤ: [11, 2],
  ユ: [11, 17],
  ヨ: [11, 12],
  ...row(5, 'ラリルレロ'),
  ワ: [11, 9],
  ヰ: [11, I],
  ヱ: [11, E],
  ヲ: [11, O],
  ヴ: [7, U]
};
/** 작은 ャュョ: 앞 글자의 자음 + 이 모음 (キャ=캬) */
const SMALL_Y: Record<string, number> = { ャ: 2, ュ: 17, ョ: 12 };
/** 작은 ァィゥェォ: 앞 글자의 자음 + 이 모음 (ティ=티, ファ=화) */
const SMALL_V: Record<string, number> = { ァ: A, ィ: I, ゥ: U, ェ: E, ォ: O };
/** ウ·フ 뒤의 작은 모음은 w 소리 (ウィ=위, フォ=훠) */
const W_GLIDE: Record<number, number> = { [A]: 9, [I]: 16, [E]: 15, [O]: 14, [U]: U };

const compose = (cho: number, jung: number, jong = 0) => String.fromCharCode(0xac00 + (cho * 21 + jung) * 28 + jong);
const JONG_N = 4;
const JONG_S = 19;

/** 히라가나 → 가타카나 */
export const toKatakana = (s: string) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

/** 가타카나(히라가나도 됨) → 한글. 가나가 아닌 글자는 그대로 둔다 */
export function kanaToHangul(input: string): string {
  const s = toKatakana(input);
  const out: { cho: number; jung: number; jong: number; w: boolean }[] = [];
  let raw = '';
  const flush = () => {
    raw += out.map((x) => compose(x.cho, x.jung, x.jong)).join('');
    out.length = 0;
  };
  for (const ch of s) {
    const last = out[out.length - 1];
    if (ch in KANA) {
      const [cho, jung] = KANA[ch]!;
      out.push({ cho, jung, jong: 0, w: ch === 'ウ' || ch === 'フ' || ch === 'ヴ' });
    } else if (ch in SMALL_Y && last) {
      last.jung = SMALL_Y[ch]!;
    } else if (ch in SMALL_V && last) {
      const v = SMALL_V[ch]!;
      last.jung = last.w ? (W_GLIDE[v] ?? v) : v;
    } else if (ch === 'ン') {
      if (last && !last.jong) last.jong = JONG_N;
      else out.push({ cho: 11, jung: EU, jong: JONG_N, w: false }); // 문장 처음의 ン: 흔치 않음 → "은"
    } else if (ch === 'ッ') {
      if (last && !last.jong) last.jong = JONG_S;
    } else if (ch === 'ー' || ch === 'ヮ') {
      // 장음은 생략 (가사 발음 표기에서 흔한 방식)
    } else {
      flush();
      raw += ch;
    }
  }
  flush();
  return raw;
}

// ---------- 일본어 문장 → 한글 발음 ----------

const JAPANESE = /[぀-ヿ㐀-䶿一-鿿ｦ-ﾟ]/;
/** 일본어(가나·한자)가 들어 있는가 */
export const hasJapanese = (s: string) => JAPANESE.test(s);

type Tokenizer = kuromoji.Tokenizer<kuromoji.IpadicFeatures>;
let tokenizer: Promise<Tokenizer> | null = null;
/** 사전을 처음 한 번만 읽는다 (1~2초) */
function getTokenizer(): Promise<Tokenizer> {
  tokenizer ??= new Promise<Tokenizer>((resolve, reject) => {
    const require = createRequire(import.meta.url);
    const dicPath = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
    kuromoji.builder({ dicPath }).build((err, t) => (err ? reject(err) : resolve(t)));
  }).catch((e) => {
    tokenizer = null; // 다음 요청에서 다시 시도
    throw e;
  });
  return tokenizer!;
}

/** 새 말 덩어리를 시작하는 품사 (이 앞에서 띄운다) */
const CONTENT = new Set(['名詞', '動詞', '形容詞', '副詞', '連体詞', '接続詞', '感動詞', '接頭詞']);
const FUNCTION = new Set(['助詞', '助動詞']);

/** 일본어 한 줄 → 한글 발음. 일본어가 없으면 빈 문자열 */
export async function japaneseToHangul(text: string): Promise<string> {
  if (!hasJapanese(text)) return '';
  const t = await getTokenizer();
  let out = '';
  let prev: kuromoji.IpadicFeatures | null = null;
  for (const tok of t.tokenize(text)) {
    const surface = tok.surface_form;
    if (/^\s+$/.test(surface)) {
      out += ' ';
      prev = null;
      continue;
    }
    // 앞이 조사·조동사로 끝났고 이번이 내용어면 띄운다 (보조 동사·접미사는 붙인다)
    const independent = CONTENT.has(tok.pos) && tok.pos_detail_1 !== '非自立' && tok.pos_detail_1 !== '接尾';
    if (prev && independent && (FUNCTION.has(prev.pos) || prev.pos === '記号') && !out.endsWith(' ')) out += ' ';
    const reading = hasJapanese(surface) ? (tok.pronunciation && tok.pronunciation !== '*' ? tok.pronunciation : tok.reading && tok.reading !== '*' ? tok.reading : surface) : surface;
    out += kanaToHangul(reading);
    prev = tok;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 200);
}
