import type { MarkdownDocJson } from '../../normalization';
import { createDefaultMarkdownDocument } from '../../document-lifecycle';
import {
  applyAcceptedPendingsToDocument,
  importPendingMarkdownRootBlock,
  preparePendingReplacements,
} from '../../pending-revisions';
import type { MarkdownDocumentWriteStore, MarkdownFilePending, MarkdownFileRevisionPlan } from '../definitions/markdownDocumentWrite';
import { selectAutomaticRevisions } from '../functions/planMarkdownRevisionBatch';

/** 单块导入可能等待 worker。两条路径都先完成准入，再由调用方复核来源和同步提交。 */
export async function prepareMarkdownRevisionBatch(input: {
  readonly store: MarkdownDocumentWriteStore;
  readonly document: MarkdownDocJson;
  readonly pendings: readonly MarkdownFilePending[];
  readonly batch: MarkdownFileRevisionPlan;
  readonly autoAccept: boolean;
}) {
  const { batch, document } = input;
  if (!input.autoAccept) {
    for (const revision of batch.setRevisions) {
      await importPendingMarkdownRootBlock(revision.newMarkdown, undefined, revision.meta);
    }
    return { document, clearBlockIds: batch.clearBlockIds, setRevisions: batch.setRevisions };
  }

  const { proposals, clearBlockIds } = selectAutomaticRevisions(input.pendings, batch);
  const prepared = await preparePendingReplacements({
    document, pendings: proposals,
    hydrateReferences: (content, metadata) => input.store.hydratePendingDocumentReferences(content, metadata),
  });
  const merged = proposals.length
    ? applyAcceptedPendingsToDocument({ docJson: document, pendings: proposals, prepared })
    : document;
  return {
    document: merged.content.length ? merged : createDefaultMarkdownDocument(),
    clearBlockIds,
    setRevisions: [],
  };
}
