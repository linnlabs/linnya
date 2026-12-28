import { readPendingMarkdownImage } from '@app/schemas';
import { isRecord } from '@linnya/foundation';
import type {
  MarkdownDocJson,
  ProseMirrorJsonNode,
} from '../../normalization/runtime';
import type {
  PendingRevision,
  PendingRevisionMetadata,
  PendingRevisionOperation,
} from '../persistence';
import type {
  MarkdownRevisionProposal,
  MarkdownRootBlockJson,
  PreparedPendingReplacement,
} from '../definitions/pendingRevisionApply';
import { createMarkdownImportIds, parseMarkdownDocJson, workspaceMarkdownSchemaLite } from '../../normalization/runtime';
import { preserveUserPresentation } from '../../edit-preservation';

type RootBlockSlot = MarkdownRootBlockJson | ProseMirrorJsonNode | null;



export function isMarkdownDocJson(value: unknown): value is MarkdownDocJson {
  return isRecord(value) && value.type === 'doc' && Array.isArray(value.content);
}

export function isRootBlock(value: unknown): value is MarkdownRootBlockJson {
  return isRecord(value)
    && value.type === 'rootBlock'
    && isRecord(value.attrs)
    && typeof value.attrs.id === 'string'
    && value.attrs.id.length > 0;
}

export function parsePendingMetadata(metaJson: string | null): PendingRevisionMetadata | null {
  if (!metaJson) return null;
  try {
    const parsed: unknown = JSON.parse(metaJson);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** 只判断字段是否存在。空值或损坏的绑定也必须交给文档引用模块完整校验。 */
export function declaresPendingReferenceBindings(
  metadata: unknown,
): metadata is { readonly document_reference_bindings: unknown } {
  return metadata !== null && typeof metadata === 'object' && 'document_reference_bindings' in metadata;
}

export function resolvePendingOperation(
  revision: { readonly operation?: PendingRevisionOperation | null },
  metadata: PendingRevisionMetadata | null
): PendingRevisionOperation {
  if (revision.operation === 'insert' || revision.operation === 'update' || revision.operation === 'delete') {
    return revision.operation;
  }
  const operation = metadata?.operation;
  return operation === 'insert' || operation === 'update' || operation === 'delete'
    ? operation
    : 'update';
}

export function planPendingImports(document: MarkdownDocJson, pendings: readonly MarkdownRevisionProposal[]) {
  const ids = createMarkdownImportIds(document);
  // 后面的待审图片也有固定身份。先接纳它们，再为前面的普通段落分配新 ID。
  const batch = pendings.map(pending => {
    const metadata = parsePendingMetadata(pending.meta_json);
    if (resolvePendingOperation(pending, metadata) === 'delete') return null;
    const empty = !pending.new_markdown.trim();
    const image = empty ? null : readPendingMarkdownImage(metadata);
    if (image) ids.reserveImage(image.id);
    return { pending, metadata, image, empty };
  });
  return { ids, batch };
}

/** 只有空文本占位块属于尚未落入正文的 insert；表格、图片等结构本身也是正文。 */
export function isEmptyPendingPlaceholder(root: ProseMirrorJsonNode | undefined): boolean {
  const inner = root?.content?.[0];
  return inner?.type === 'baseBlock' && (inner.content?.length ?? 0) === 0;
}

export function mergeRootBlockAttrs(
  oldRoot: ProseMirrorJsonNode,
  newRoot: MarkdownRootBlockJson,
  preserveId: string
): MarkdownRootBlockJson {
  const oldAttrs = isRecord(oldRoot.attrs) ? oldRoot.attrs : {};
  const newAttrs = isRecord(newRoot.attrs) ? newRoot.attrs : {};
  const oldContent = oldRoot.content?.[0];
  const newContent = newRoot.content?.[0];
  // Markdown 不表达这些呈现属性；正文修改不能用导入器默认值清除用户的块级排版。
  // 仅同类型块继承呈现，不回填标题级别、列表语义等已经由新正文决定的属性。
  const presentation = oldContent?.type === newContent?.type && oldContent?.attrs
    ? Object.fromEntries(['textColor', 'backgroundColor', 'textAlign']
      .filter(key => Object.prototype.hasOwnProperty.call(oldContent.attrs ?? {}, key))
      .map(key => [key, oldContent.attrs?.[key]]))
    : {};
  return {
    ...newRoot,
    // 正文 Pending 不拥有批注。导入器为新 root 补出的 annotations=[] 不能清空
    // 已经由 Annotation 用例接纳的基线批注（file-write 可在同事务中新增批注）。
    attrs: {
      ...oldAttrs, ...newAttrs, id: preserveId, annotations: oldAttrs.annotations ?? [],
      backgroundColor: oldAttrs.backgroundColor ?? null,
      textColor: oldAttrs.textColor ?? null,
    },
    ...(newContent ? { content: [{ ...newContent, attrs: { ...newContent.attrs, ...presentation } }] } : {}),
  };
}

/** 单块 pending 不含前一项；全文规划的间隔优先，否则保留旧列表的已知间隔。 */
export function restorePendingListSpacing(
  oldRoot: ProseMirrorJsonNode | undefined,
  newRoot: MarkdownRootBlockJson,
  admittedSpacing: unknown,
): MarkdownRootBlockJson {
  const oldList = oldRoot?.content?.find(child => child.type === 'listItemBlock');
  const spacing = admittedSpacing ?? oldList?.attrs?.separatorBefore;
  if (spacing !== 'tight' && spacing !== 'loose') return newRoot;
  return {
    ...newRoot,
    content: newRoot.content?.map(child => child.type === 'listItemBlock'
      ? { ...child, attrs: { ...child.attrs, separatorBefore: spacing } } : child),
  };
}

export function buildRootBlockIndex(content: readonly ProseMirrorJsonNode[]): Map<string, number> {
  const index = new Map<string, number>();
  content.forEach((node, position) => {
    if (isRootBlock(node)) {
      index.set(String(node.attrs.id), position);
    }
  });
  return index;
}

function withoutRemovedSlots(docJson: MarkdownDocJson, slots: RootBlockSlot[]): MarkdownDocJson {
  return {
    ...docJson,
    content: slots.filter((node): node is ProseMirrorJsonNode => node !== null),
  };
}

export function applyAcceptedPendingsToDocument(input: {
  readonly docJson: MarkdownDocJson;
  readonly pendings: readonly MarkdownRevisionProposal[];
  readonly prepared: ReadonlyMap<string, PreparedPendingReplacement>;
}): MarkdownDocJson {
  const slots: RootBlockSlot[] = [...input.docJson.content];
  const rootIndex = buildRootBlockIndex(input.docJson.content);

  for (const pending of input.pendings) {
    const operation = resolvePendingOperation(pending, parsePendingMetadata(pending.meta_json));
    const position = rootIndex.get(pending.target_block_id);
    const root = position === undefined ? undefined : slots[position];
    if (position === undefined || !root) {
      throw new Error(`[PendingRevisionApplyService] 接受修订的目标 rootBlock 不存在: blockId=${pending.target_block_id}`);
    }

    if (operation === 'delete') {
      slots[position] = null;
      continue;
    }

    const replacement = input.prepared.get(pending.target_block_id);
    if (!replacement) {
      throw new Error(`[PendingRevisionApplyService] 缺少预解析结果: blockId=${pending.target_block_id}`);
    }
    // 非空提议在准备阶段已经继承同一基线的根属性和段落排版。
    // 普通段落没有任何行内标记时，不必为颜色和高亮再建两棵 PM 树。
    const paragraph = root.content?.[0];
    if (paragraph?.type === 'baseBlock' && replacement.rootBlock.content?.[0]?.type === 'baseBlock'
      && pending.new_markdown.trim() && !paragraph.content?.some(child => child.marks?.length)) {
      slots[position] = replacement.rootBlock;
      continue;
    }
    const restored = preserveUserPresentation(
      workspaceMarkdownSchemaLite.nodeFromJSON(root),
      workspaceMarkdownSchemaLite.nodeFromJSON(replacement.rootBlock),
    );
    const restoredDoc = parseMarkdownDocJson({ type: 'doc', content: [restored.toJSON()] });
    slots[position] = mergeRootBlockAttrs(
      root,
      { ...replacement.rootBlock, content: restoredDoc.content[0].content },
      pending.target_block_id
    );
  }

  return withoutRemovedSlots(input.docJson, slots);
}

export function applyRejectedPendingsToDocument(input: {
  readonly docJson: MarkdownDocJson;
  readonly pendings: readonly PendingRevision[];
}): MarkdownDocJson {
  const slots: RootBlockSlot[] = [...input.docJson.content];
  const rootIndex = buildRootBlockIndex(input.docJson.content);

  for (const pending of input.pendings) {
    const operation = resolvePendingOperation(pending, parsePendingMetadata(pending.meta_json));
    if (operation !== 'insert') {
      continue;
    }

    const position = rootIndex.get(pending.target_block_id);
    // 用户草稿已删除插入占位块时，拒绝只需让提交事务清理对应 Pending。
    if (position === undefined) continue;

    if (isEmptyPendingPlaceholder(slots[position] ?? undefined)) {
      slots[position] = null;
    }
  }

  return withoutRemovedSlots(input.docJson, slots);
}

export { isRecord } from '@linnya/foundation';
