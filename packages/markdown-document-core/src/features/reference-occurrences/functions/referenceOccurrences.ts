import { InlineDocumentReferenceAttrsSchema, type JsonValue } from '@app/schemas';
import type { InlineAtomText, ReferenceOccurrence } from '../definitions/referenceOccurrence';
import { readIdentifiedRoots, readInlineLines } from './inlineText';
import { readSentenceContext } from './sentenceContext';

/**
 * 文档里每个行内引用出现在哪个根块、前后是什么话，按 referenceId 取。
 * 引用本身在前后文里显示成 atomText 给的文字（通常是“文档 › 小节”标签）。
 */
export function readReferenceOccurrences(document: JsonValue, atomText: InlineAtomText): Map<string, ReferenceOccurrence> {
  const occurrences = new Map<string, ReferenceOccurrence>();
  for (const { id, root } of readIdentifiedRoots(document)) {
    for (const line of readInlineLines(root, atomText)) {
      for (const piece of line.pieces) {
        if (piece.node.type !== 'documentReference') continue;
        const { referenceId } = InlineDocumentReferenceAttrsSchema.parse(piece.node.attrs);
        occurrences.set(referenceId, {
          referenceId,
          rootBlockId: id,
          context: readSentenceContext(line.text, piece.start, piece.start + piece.text.length),
        });
      }
    }
  }
  return occurrences;
}
