import { readBlockText } from '@linnya/markdown-document-core/block-text';
import type { DocumentCommentBlockTextReader } from '@app/schemas';
import type { MarkdownDocJson } from '../../normalization/runtime';
import {
  parsePendingMetadata,
  preparePendingReplacements,
  resolvePendingOperation,
  type PendingRevision,
} from '../../pending-revisions';

/**
 * 有待审修订时，同一块有两种读法：现在的正文，和接受以后的样子。界面上两份文字都看得见，
 * 用户和 Agent 各自按哪一份选的字都有可能，所以两种都要找。
 */
export interface MarkdownBlockTexts {
  readonly baseline: DocumentCommentBlockTextReader;
  /** 没有待审修订时为 null。 */
  readonly accepted: DocumentCommentBlockTextReader | null;
}

/** 返回按根块编号取文字的函数；从那一块起往后数第几块。 */
export async function readAnnotatedBlockTexts(input: {
  readonly document: MarkdownDocJson;
  readonly pendings: readonly PendingRevision[];
  readonly hydrateReferences: (content: MarkdownDocJson, metadata: unknown) => MarkdownDocJson;
}): Promise<(blockId: string) => MarkdownBlockTexts & { readonly index: number }> {
  const { document, pendings } = input;
  const indexById = new Map(document.content.map((root, index) => [root.attrs?.id, index]));
  const prepared = await preparePendingReplacements(input);
  const replacements = new Map(pendings.map(pending => [pending.target_block_id, prepared.get(pending.id)?.rootBlock]));
  const deleted = new Set(pendings
    .filter(pending => resolvePendingOperation(pending, parsePendingMetadata(pending.meta_json)) === 'delete')
    .map(pending => pending.target_block_id));
  // 接受以后，待删除的块不再占位置；跨段的原文要按剩下的块往后数。
  const accepted = document.content.filter(root => !deleted.has(String(root.attrs?.id)));
  const acceptedIndexById = new Map(accepted.map((root, index) => [root.attrs?.id, index]));

  return blockId => {
    const index = indexById.get(blockId) ?? -1;
    const acceptedIndex = acceptedIndexById.get(blockId);
    return {
      index,
      baseline: block => {
        const root = document.content[index + block];
        return root ? readBlockText(root) : null;
      },
      accepted: pendings.length === 0 || acceptedIndex === undefined ? null : block => {
        const root = accepted[acceptedIndex + block];
        return root ? readBlockText(replacements.get(String(root.attrs?.id)) ?? root) : null;
      },
    };
  };
}
