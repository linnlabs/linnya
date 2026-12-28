import { hydrateMarkdownDocumentImages } from '../../image-content';
import {
  attachCitationNodesToDocJson,
  importMarkdownToDocJson,
  type MarkdownDocJson,
  type ProseMirrorJsonNode,
} from '../../normalization/runtime';
import type {
  MarkdownImporter,
  MarkdownRevisionProposal,
  MarkdownRootBlockJson,
  PreparedPendingReplacement,
} from '../definitions/pendingRevisionApply';
import {
  buildRootBlockIndex,
  declaresPendingReferenceBindings,
  isRecord,
  isRootBlock,
  mergeRootBlockAttrs,
  planPendingImports,
  restorePendingListSpacing,
} from '../functions/pendingRevisionApplyRules';
import {
  extractPendingCitationHydration,
  extractPendingCitationLinkHydration,
} from '../functions/admitPendingCitationHydration';
import { importPendingMarkdownRootBlock } from './importPendingMarkdownRootBlock';

function createEmptyRootBlock(
  preserveId: string,
  nextBlockId: () => string,
  oldRoot?: ProseMirrorJsonNode
): MarkdownRootBlockJson {
  const oldAttrs = isRecord(oldRoot?.attrs) ? oldRoot.attrs : {};
  const oldInner = Array.isArray(oldRoot?.content) ? oldRoot.content[0] : undefined;
  const oldInnerId =
    isRecord(oldInner?.attrs) && typeof oldInner.attrs.id === 'string'
      ? oldInner.attrs.id
      : nextBlockId();

  return {
    type: 'rootBlock',
    attrs: {
      ...oldAttrs,
      id: preserveId,
    },
    content: [
      {
        type: 'baseBlock',
        attrs: { id: oldInnerId },
        content: [],
      },
    ],
  };
}

/** 每块只有一条最终提议。手动接受、自动接受和预览按块身份共用解析与图片、引用恢复。 */
export async function preparePendingReplacements(input: {
  readonly document: MarkdownDocJson;
  readonly pendings: readonly MarkdownRevisionProposal[];
  readonly hydrateReferences: (content: MarkdownDocJson, metadata: unknown) => MarkdownDocJson;
  readonly importer?: MarkdownImporter;
  readonly signal?: AbortSignal;
}): Promise<Map<string, PreparedPendingReplacement>> {
  input.signal?.throwIfAborted();
  const { ids, batch } = planPendingImports(input.document, input.pendings);
  const rootIndex = buildRootBlockIndex(input.document.content);
  const prepared = new Map<string, PreparedPendingReplacement>();
  for (const item of batch) {
    if (!item) continue;
    input.signal?.throwIfAborted();
    const { pending, metadata, image } = item;
    const oldRoot = input.document.content[rootIndex.get(pending.target_block_id) ?? -1];
    if (item.empty) {
      prepared.set(pending.target_block_id, {
        rootBlock: createEmptyRootBlock(pending.target_block_id, ids.nextBlockId, oldRoot),
      });
      continue;
    }
    const imported = await importPendingMarkdownRootBlock(
      pending.new_markdown,
      input.importer ?? importMarkdownToDocJson,
      metadata,
      ids,
    );
    input.signal?.throwIfAborted();
    if (!imported)
      throw new Error(`Pending Markdown 解析未返回正文: blockId=${pending.target_block_id}`);
    // 默认导入已经过完整 schema 校验。仅记录工具来源、操作或排版时无需重复还原引用；
    // 自定义导入器的输出仍交给原来的准入链路。
    const parsed: MarkdownDocJson = { type: 'doc', content: [imported] };
    let content = declaresPendingReferenceBindings(metadata) || (input.importer && input.importer !== importMarkdownToDocJson)
      ? input.hydrateReferences(parsed, metadata)
      : parsed;
    content = hydrateMarkdownDocumentImages(content, new Map(image ? [[image.id, image]] : []));
    const citations = extractPendingCitationHydration(metadata, pending.target_block_id);
    const links = extractPendingCitationLinkHydration(metadata, pending.target_block_id);
    if (citations || links)
      content = attachCitationNodesToDocJson(content, citations ?? {}, links ?? {});
    const [root] = content.content.filter(isRootBlock);
    const replacement = restorePendingListSpacing(oldRoot, root, metadata?.listSeparatorBefore);
    prepared.set(pending.target_block_id, {
      rootBlock: mergeRootBlockAttrs(oldRoot ?? root, replacement, pending.target_block_id),
    });
  }
  return prepared;
}
