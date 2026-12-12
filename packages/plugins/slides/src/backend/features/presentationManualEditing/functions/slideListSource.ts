import type ts from 'typescript';

/**
 * 一项只带一个分隔符。通常用前面的逗号，首项才用后面的逗号。
 * 这样新增项不占用其他项的缩进和注释，移动后仍能原样撤掉它自己的分隔符。
 */
export function createSlideListInsertion(
  file: ts.SourceFile,
  array: ts.ArrayLiteralExpression,
  index: number,
  name: string,
  newline: string,
) {
  const first = array.elements[0];
  if (!first) return { offset: array.elements.pos, text: name };
  const firstStart = first.getStart(file);
  const { line, character } = file.getLineAndCharacterOfPosition(firstStart);
  const multiline = file.getLineAndCharacterOfPosition(array.getStart(file)).line !== line;
  const prefix = file.text.slice(firstStart - character, firstStart);
  const indent = /^[\t ]*$/u.test(prefix) ? prefix : '';
  const separator = multiline ? ',' + newline + indent : ', ';
  return index === 0
    ? { offset: firstStart, text: name + separator }
    : { offset: array.elements[index - 1].end, text: separator + name };
}

/** 只搬动标识符和它的分隔符，数组首尾（包括尾逗号）始终留在原文里。 */
export function removeOrMoveSlideListEntry(
  file: ts.SourceFile,
  elements: readonly ts.Identifier[],
  index: number,
  toIndex?: number,
): string {
  const source = file.text;
  const names = elements.map(entry => entry.getText(file));
  const separators = elements.slice(1).map((entry, i) => source.slice(elements[i].end, entry.getStart(file)));
  const separatorIndex = Math.max(0, index - 1);
  const [name] = names.splice(index, 1);
  const [separator] = separators.splice(separatorIndex, 1);
  if (toIndex !== undefined) {
    names.splice(toIndex, 0, name);
    separators.splice(Math.max(0, toIndex - 1), 0, separator);
  } else if (!/^,[\t ]*(?:\r?\n[\t ]*)?$/u.test(separator)) {
    // 手写分隔符可能夹有注释、额外空行，甚至注释里的逗号。只去掉 AST 定位的真逗号。
    const comma = elements[separatorIndex + 1].pos - 1 - elements[separatorIndex].end;
    const preserved = separator.slice(0, comma) + separator.slice(comma + 1);
    if (index === 0) names[0] = preserved + names[0];
    else names[separatorIndex] += preserved;
  }
  const list = names.map((entry, i) => i === 0 ? entry : separators[i - 1] + entry).join('');
  return source.slice(0, elements[0].getStart(file)) + list + source.slice(elements[elements.length - 1].end);
}
