import { readSlideSourceStructure, SlidesSlideInsertionSourceError } from './insertBlankSlideIntoDeckSource.js';
import { removeOrMoveSlideListEntry } from './slideListSource.js';

/** 重排只改 compose 顺序，不搬移有词法依赖的作者语句。 */
export function moveSlideInDeckSource(source: string, count: number, index: number, toIndex: number): string {
  const { list, sourceFile } = readSlideSourceStructure(source, count);
  if (![index, toIndex].every(value => Number.isSafeInteger(value) && value >= 0 && value < count)) throw new SlidesSlideInsertionSourceError('slide_structure_invalid', '页面重排位置无效。');
  return removeOrMoveSlideListEntry(sourceFile, list.elements, index, toIndex);
}
