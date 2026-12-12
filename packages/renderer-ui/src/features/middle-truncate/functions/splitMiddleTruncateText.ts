import type { MiddleTruncateParts } from '../definitions/middleTruncate';

/**
 * 尾段保留的主体宽度，按“半角字符”计：汉字、全角标点和表情各算 2。
 * 同一批文件的名字往往只在末尾不同（final-v3 / final-v4、（初稿）/（终版）），
 * 8 个半角宽（约 4 个汉字）刚好容纳常见的版本号与后缀，又给前段留出足够空间认出名字开头。
 */
const TAIL_STEM_UNITS = 8;

// 只认短的、含字母的半角扩展名：“报告.终版”里的点号和“v1.2”的小数点都不是扩展名，交给尾段宽度规则处理。
const EXTENSION_PATTERN = /\.(?=[0-9]*[A-Za-z])[A-Za-z0-9]{1,8}$/;
const WIDE_CHARACTER_PATTERN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿！-｠￠-￦]|\p{Extended_Pictographic}/u;
// 不能作为尾段第一个字符的码点：组合附加符、变体选择符和零宽连接符都属于前一个字。
const ATTACHED_TO_PREVIOUS_PATTERN = /^[\p{M}‍︀-️]/u;

function characterUnits(character: string): number {
  return WIDE_CHARACTER_PATTERN.test(character) ? 2 : 1;
}

function readExtension(text: string): string {
  const match = EXTENSION_PATTERN.exec(text);
  // 以点开头的整串（.env、.gitignore）是名字本身，不是扩展名。
  return match && match.index > 0 ? match[0] : '';
}

/**
 * 把名称拆成“可截短的前段 + 完整显示的尾段”。尾段 = 主体最后约 8 个半角宽 + 扩展名。
 * 主体整个都放得进尾段时不拆主体：前段必须留有文字，否则空间不够时没有可截的部分，省略号也无处出现。
 */
export function splitMiddleTruncateText(text: string): MiddleTruncateParts {
  const extension = readExtension(text);
  const characters = Array.from(text.slice(0, text.length - extension.length));
  let cut = characters.length;
  let units = 0;
  while (cut > 0) {
    const next = units + characterUnits(characters[cut - 1]);
    if (next > TAIL_STEM_UNITS) break;
    units = next;
    cut -= 1;
  }
  // 切口不能落在一个字的中间（带声调的字母、肤色或 ZWJ 组合表情）：往前挪到这个字的开头。
  while (cut > 0 && cut < characters.length && (ATTACHED_TO_PREVIOUS_PATTERN.test(characters[cut]) || characters[cut - 1] === '‍')) cut -= 1;
  if (cut === 0) return { head: characters.join(''), tail: extension };
  return {
    head: characters.slice(0, cut).join(''),
    tail: characters.slice(cut).join('') + extension,
  };
}
