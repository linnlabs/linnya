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
  const indexById = new Map<string, number>();
  document.content.forEach((root, index) => {
    if (typeof root.attrs?.id === 'string') indexById.set(root.attrs.id, index);
  });
  // 没有待审提议时，两种读法完全相同，避免复制整篇根数组和建立替换、删除及位置索引。
  const accepted = pendings.length ? await prepareAcceptedTexts(input) : null;
  return blockId => {
    const index = indexById.get(blockId) ?? -1;
    return {
      index,
      baseline: block => {
        const root = document.content[index + block];
        return root ? readBlockText(root) : null;
      },
      accepted: accepted?.(blockId) ?? null,
    };
  };
}

async function prepareAcceptedTexts(input: Parameters<typeof readAnnotatedBlockTexts>[0]) {
  const { document, pendings } = input;
  // 与预览、接受修订一致，替换内容按目标块编号查找。同一段的提议编号可能随编辑变化。
  const replacements = await preparePendingReplacements(input);
  const deleted = new Set(pendings
    .filter(pending => resolvePendingOperation(pending, parsePendingMetadata(pending.meta_json)) === 'delete')
    .map(pending => pending.target_block_id));
  // 接受以后，待删除的块不再占位置；跨段的原文要按剩下的块往后数。
  const accepted = document.content.filter(root => !deleted.has(String(root.attrs?.id)));
  const acceptedIndexById = new Map(accepted.map((root, index) => [root.attrs?.id, index]));

  return (blockId: string): MarkdownBlockTexts['accepted'] => {
    const index = acceptedIndexById.get(blockId);
    if (index === undefined) return null;
    return block => {
      const root = accepted[index + block];
      return root ? readBlockText(replacements.get(String(root.attrs?.id))?.rootBlock ?? root) : null;
    };
  };
}
