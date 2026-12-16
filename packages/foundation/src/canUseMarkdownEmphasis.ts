import { markdownEmphasisFlanking } from './markdownEmphasisFlanking.js';

/** 相邻的星号可能同时关闭前一段并打开下一段。此时两端必须都能配对。 */
function canFollowDelimiter(before: string, delimiter: string, first: string): boolean {
  const run = before.slice(-4).match(/(?<![\\*])\*{1,3}$|(?<![\\~])~~$/u)?.[0];
  if (!run) return true;
  if (run === delimiter) return false;
  // 交叉选区的内层在外层结束后继续。三个闭星号再紧接开星号，会把两个起点不同的范围配错。
  if (run === '***' && delimiter !== '~~') return false;
  const previous = before.slice(0, -run.length);
  // GFM 的星号与波浪线紧贴时，不能依赖另一种分隔符充当外侧标点。
  const joint = markdownEmphasisFlanking(previous, first);
  if (run === '~~' || delimiter === '~~') return joint.canCloseBeforeWord;
  return joint.canOpen && (first === '~' ? joint.canCloseBeforeWord : joint.canClose);
}

/**
 * 判断已转义的 Markdown 正文能否由星号或双波浪线包裹。左右上下文是已写出的语法，
 * 例如反引号和链接括号也参与邻接；空串表示行边界。下划线不使用此规则。
 * https://github.com/tats-u/markdown-cjk-friendly/blob/main/implementers-tips.md
 */
export function canUseMarkdownEmphasis(
  delimiter: '*' | '**' | '~~', body: string, before: string, after: string,
): boolean {
  // 粗斜体的相邻星号组成同一个分隔符串，要跨过内层星号再判断；转义的字面星号不参与合并。
  const nested = delimiter === '**' ? '*' : '**';
  const stars = delimiter !== '~~';
  const start = stars && body.startsWith(nested) ? nested.length : 0;
  const closingBody = stars && body.endsWith(nested) && !body.endsWith(`\\${nested}`)
    ? body.slice(0, -nested.length) : body;
  const first = body.slice(start).match(/^./su)?.[0] ?? '';
  const last = closingBody[closingBody.length - 1];
  // 转义判断也要排除内层闭合符，否则粗斜体末尾的字面星号会被误判成分隔符。
  if (!first || !last || first === delimiter[0] || (last === delimiter[0] && !closingBody.endsWith(`\\${last}`))) return false;
  return markdownEmphasisFlanking(before, first).canOpen
    && markdownEmphasisFlanking(closingBody, after).canClose
    && canFollowDelimiter(before, delimiter, first);
}
