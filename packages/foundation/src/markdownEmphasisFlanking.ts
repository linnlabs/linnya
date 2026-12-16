// ECMAScript 没有 East_Asian_Width 属性。按 Unicode 17 EastAsianWidth.txt 合并 W/F/H，
// 排除 Emoji_Presentation，韩文用 Script 属性单独识别（部分字母的宽度为 N）。
// https://www.unicode.org/Public/17.0.0/ucd/EastAsianWidth.txt
const CJK = new RegExp('[' + [
  String.raw`\p{Script=Hangul}\u20a9\u2329-\u232a\u2630-\u2637\u268a-\u268f`,
  String.raw`\u2e80-\u2e99\u2e9b-\u2ef3\u2f00-\u2fd5\u2ff0-\u302d\u3030-\u303e`,
  String.raw`\u3041-\u3096\u3099-\u30ff\u3105-\u312f\u3190-\u31e5\u31ef-\u31ff`,
  String.raw`\u3220-\u3247\u3250-\u325f\u327f-\ua48c\ua490-\ua4c6\uf900-\ufaff`,
  String.raw`\ufe10-\ufe19\ufe30-\ufe52\ufe54-\ufe66\ufe68-\ufe6b\uff01-\uff9f\uffe0-\uffe6\uffe8-\uffee`,
  String.raw`\u{16fe0}-\u{16fe4}\u{16ff0}-\u{16ff6}\u{17000}-\u{18cd5}\u{18cff}-\u{18d1e}\u{18d80}-\u{18df2}`,
  String.raw`\u{1aff0}-\u{1aff3}\u{1aff5}-\u{1affb}\u{1affd}-\u{1affe}\u{1b000}-\u{1b122}\u{1b132}`,
  String.raw`\u{1b150}-\u{1b152}\u{1b155}\u{1b164}-\u{1b167}\u{1b170}-\u{1b2fb}\u{1d300}-\u{1d356}`,
  String.raw`\u{1d360}-\u{1d376}\u{1f200}\u{1f202}\u{1f210}-\u{1f219}\u{1f21b}-\u{1f22e}`,
  String.raw`\u{1f230}-\u{1f231}\u{1f237}\u{1f23b}\u{1f240}-\u{1f248}\u{1f260}-\u{1f265}`,
  String.raw`\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}`,
].join('') + ']', 'u');
const PUNCTUATION = /[\p{P}\p{S}]/u;

/** 分隔符左侧的非 Emoji 变体跟随基字；弯引号只有在带全角变体时才是 CJK 标点。 */
function preceding(text: string): string {
  return text.slice(-3).match(/.[\ufe00-\ufe0e]?$/su)?.[0] ?? '';
}

function isCjk(sequence: string): boolean {
  return CJK.test(sequence) || /[‘’“”]\ufe01/u.test(sequence);
}

/** 分隔符串两侧的真实 Markdown 上下文。变体选择符只向左寻找基字，不与后文组合。 */
export function markdownEmphasisFlanking(before: string, after: string) {
  const left = preceding(before);
  const right = after.match(/^./su)?.[0] ?? '';
  const leftSpace = !left || /\s/u.test(left);
  const rightSpace = !right || /\s/u.test(right);
  const leftPunctuation = PUNCTUATION.test(left);
  const rightPunctuation = PUNCTUATION.test(right);
  const leftCjk = isCjk(left);
  const cjk = leftCjk || isCjk(right);
  return {
    canOpen: !rightSpace && (!rightPunctuation || leftSpace || leftPunctuation || cjk || /[\u{e0100}-\u{e01ef}]/u.test(left)),
    canCloseBeforeWord: !leftSpace && (!leftPunctuation || leftCjk),
    canClose: !leftSpace && (!leftPunctuation || rightSpace || rightPunctuation || cjk),
  };
}
