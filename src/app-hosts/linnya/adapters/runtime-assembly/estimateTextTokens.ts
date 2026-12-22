/**
 * 按字符种类估算一段文字占多少 token，不带词表。
 *
 * 只用于发送前的预算：何时整理历史、能否发送、工具结果截多长、用量环。计费看服务商返回的用量。
 * 各家模型的词表不同，按 GPT-4 时代的词表精确计数，对它们同样只是估算，却要常驻约 20 MB。
 *
 * 权重是百分之一 token，由最小二乘对着 cl100k_base 拟合：真实对话的正文与工具结果、中英文文档、
 * 代码、JSON、样式，加 13 种语言的界面文案，一半拟合一半检验。拟合结果与已知偏差见本目录 README，改权重要重新拟合，
 * 不要按单个例子调。
 */
const HAN = 104;
const FULLWIDTH_PUNCTUATION = 168;
const KANA = 89;
const HANGUL = 89;
const NON_LATIN_LETTER = 35;
const ACCENTED_LATIN = 165;
/** 表情和生僻字占两个代理项，这里按每个代理项计。 */
const SURROGATE = 190;
const GENERAL_PUNCTUATION = 140;
const OTHER = 155;
/** 每 8 个连续字母算一段，常见单词正好一段。 */
const LETTER_CHUNK = 63;
/** camelCase 的内部大写通常会切开一个 token。 */
const CASE_SWITCH = 37;
/** 分词器每 3 位数字切一段。 */
const DIGIT_CHUNK = 137;
const SYMBOL = 26;
const SYMBOL_RUN = 63;
/** 连续换行、连续空白各自合并，缩进再深也只算一段。 */
const NEWLINE_RUN = 40;
const SPACE_RUN = 40;

type AsciiKind = 'letter' | 'digit' | 'newline' | 'space' | 'symbol';

export function estimateTextTokens(text: string): number {
  let weight = 0;
  let previous: AsciiKind | undefined;
  let run = 0;
  let afterLowercase = false;

  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0x80) {
      weight += nonAsciiWeight(code);
      previous = undefined;
      continue;
    }
    const kind = asciiKind(code);
    run = kind === previous ? run + 1 : 0;
    if (kind === 'letter') {
      const lowercase = code >= 0x61;
      if (run % 8 === 0) weight += LETTER_CHUNK;
      if (run > 0 && afterLowercase && !lowercase) weight += CASE_SWITCH;
      afterLowercase = lowercase;
    } else if (kind === 'digit') {
      if (run % 3 === 0) weight += DIGIT_CHUNK;
    } else if (kind === 'symbol') {
      weight += run === 0 ? SYMBOL_RUN + SYMBOL : SYMBOL;
    } else if (run === 0) {
      weight += kind === 'newline' ? NEWLINE_RUN : SPACE_RUN;
    }
    previous = kind;
  }
  return Math.ceil(weight / 100);
}

function asciiKind(code: number): AsciiKind {
  if ((code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a)) return 'letter';
  if (code === 0x20 || (code >= 0x09 && code <= 0x0d && code !== 0x0a)) return 'space';
  if (code >= 0x30 && code <= 0x39) return 'digit';
  return code === 0x0a ? 'newline' : 'symbol';
}

function nonAsciiWeight(code: number): number {
  if (code >= 0x3400 && code <= 0x9fff) return HAN;
  if ((code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) return FULLWIDTH_PUNCTUATION;
  if (code >= 0x3040 && code <= 0x30ff) return KANA;
  if (code >= 0xac00 && code <= 0xd7af) return HANGUL;
  if (code < 0x370) return ACCENTED_LATIN;
  if (code < 0x2000) return NON_LATIN_LETTER;
  if (code <= 0x206f) return GENERAL_PUNCTUATION;
  return code >= 0xd800 && code <= 0xdfff ? SURROGATE : OTHER;
}
