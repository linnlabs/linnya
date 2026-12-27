import {
  MarkdownAnnotationsSchema,
  type MarkdownAnnotation,
} from '@app/schemas';
import type { PlannedMarkdownAnnotationComment } from '../../normalization';
import type { FlattenedMarkdownBlock } from '../../../shared';
import type {
  MarkdownAnnotationCreationDraft,
} from '../orchestration/applyMarkdownAnnotationChanges';
import type {
  MarkdownAnnotationDeletion,
  MarkdownAnnotationUpdate,
} from './applyMarkdownAnnotationMutations';
import { isRecord } from '@linnya/foundation';
import { admitUserAnnotationChanges, isUserAnnotation } from './protectUserAnnotation';

interface JsonNodeLike {
  readonly type?: unknown;
  readonly attrs?: unknown;
}

/** 目标文本想删除或改动、但按规则原样保留的用户批注编号。 */
export interface RetainedUserAnnotations {
  readonly omitted: readonly string[];
  readonly altered: readonly string[];
}

export interface MarkdownFileAnnotationChangePlan {
  readonly creations: readonly MarkdownAnnotationCreationDraft[];
  readonly updates: readonly MarkdownAnnotationUpdate[];
  readonly deletions: readonly MarkdownAnnotationDeletion[];
  readonly retainedUserAnnotations: RetainedUserAnnotations;
}

function readAnnotationsByBlockId(document: unknown): ReadonlyMap<string, readonly MarkdownAnnotation[]> {
  const annotationsByBlockId = new Map<string, readonly MarkdownAnnotation[]>();
  if (!isRecord(document) || !Array.isArray(document.content)) return annotationsByBlockId;

  for (const candidate of document.content) {
    const node: JsonNodeLike = isRecord(candidate) ? candidate : {};
    if (node.type !== 'rootBlock' || !isRecord(node.attrs)) continue;
    const blockId = node.attrs.id;
    if (typeof blockId !== 'string') continue;
    annotationsByBlockId.set(
      blockId,
      MarkdownAnnotationsSchema.parse(node.attrs.annotations ?? []),
    );
  }
  return annotationsByBlockId;
}

function annotationsEqual(left: MarkdownAnnotation, right: MarkdownAnnotation): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** 错误直接给 Agent 读，要说清这条批注原来在哪、下一步怎么改，不能让它把已有批注当成新批注重建。 */
function describeMisplacedAnnotation(
  target: Pick<FlattenedMarkdownBlock, 'ref'>,
  annotationId: string,
  owner: Pick<FlattenedMarkdownBlock, 'ref'> | undefined,
  ownerRemoval: 'pending' | 'immediate' | null,
): string {
  if (!owner) {
    return `${target.ref} 包含未知 canonical 批注 ${annotationId}；新增批注请使用普通 HTML comment。`;
  }
  if (ownerRemoval) {
    return `批注 ${annotationId} 所在的段落 ${owner.ref} 已经不在正文里，它的批注注释却还留着。` +
      '删除或合并段落时，请连同该段的批注注释一起删除后重试；' +
      (ownerRemoval === 'pending' ? '批注会随段落的删除提议等待用户确认。' : '批注会随段落一起删除。');
  }
  return `批注 ${annotationId} 属于段落 ${owner.ref}，不能移到段落 ${target.ref}。` +
    `请把这条批注注释放回 ${owner.ref} 的正文之后再重试。`;
}

/**
 * 把 file-style Markdown 的 comment 字符变化解释为 Annotation 增删改。
 * 普通 comment 只表达新增；canonical envelope 以稳定 ID 表达保留、编辑或删除。
 * 批注变化立即生效，正文删除却要等用户决定。待确认删除的段落在目标文本里本来就不出现，
 * 缺少它的批注不代表要求删除批注；此时先删，用户拒绝后只能找回段落，找不回批注。
 *
 * 用户写的批注只能由用户删除或改写。目标文本漏写或改动它时不报错，照常写入其余变化，
 * 并返回被保留的编号，由回执告诉 Agent，避免它向用户谎报已删除。
 */
export function planMarkdownFileAnnotationChanges(params: {
  readonly currentDocument: unknown;
  readonly currentBlocks: readonly Pick<FlattenedMarkdownBlock, 'blockId' | 'ref'>[];
  readonly annotationComments: readonly PlannedMarkdownAnnotationComment[];
  /** 写入前或写入后处于待确认删除的块，其批注随段落一起等待用户决定。 */
  readonly pendingDeletionBlockIds: ReadonlySet<string>;
  /** 本次当场移除的块：撤掉的未接受新增块，以及直接写入时删除的段落。其上的批注没有段落可留。 */
  readonly withdrawnBlockIds: ReadonlySet<string>;
}): MarkdownFileAnnotationChangePlan {
  const currentByBlockId = readAnnotationsByBlockId(params.currentDocument);
  const commentsByIndex = new Map<number, PlannedMarkdownAnnotationComment[]>();
  for (const comment of params.annotationComments) {
    const bucket = commentsByIndex.get(comment.targetBlockIndex);
    if (bucket) bucket.push(comment);
    else commentsByIndex.set(comment.targetBlockIndex, [comment]);
  }

  const ownerByAnnotationId = new Map(params.currentBlocks.flatMap(block =>
    (currentByBlockId.get(block.blockId) ?? []).map(annotation => [annotation.id, block] as const)));
  const creations: MarkdownAnnotationCreationDraft[] = [];
  const updates: MarkdownAnnotationUpdate[] = [];
  const deletions: MarkdownAnnotationDeletion[] = [];
  const omitted: string[] = [];
  const altered: string[] = [];

  for (let index = 0; index < params.currentBlocks.length; index += 1) {
    const block = params.currentBlocks[index];
    if (!block) continue;
    const targetComments = commentsByIndex.get(index) ?? [];
    const targetCanonical = targetComments
      .filter(comment => comment.parsed.kind === 'canonical')
      .map(comment => comment.parsed.kind === 'canonical' ? comment.parsed.annotation : null)
      .filter((annotation): annotation is MarkdownAnnotation => annotation !== null);
    const current = currentByBlockId.get(block.blockId) ?? [];
    const currentById = new Map(current.map(annotation => [annotation.id, annotation]));
    const targetIds = new Set<string>();

    for (const annotation of targetCanonical) {
      if (targetIds.has(annotation.id)) {
        throw new Error(`[MarkdownAnnotation] ${block.ref} 重复声明批注: ${annotation.id}`);
      }
      targetIds.add(annotation.id);
      const existing = currentById.get(annotation.id);
      if (!existing) {
        const owner = ownerByAnnotationId.get(annotation.id);
        throw new Error(`[MarkdownAnnotation] ${describeMisplacedAnnotation(
          block, annotation.id, owner,
          owner === undefined ? null
            : params.withdrawnBlockIds.has(owner.blockId) ? 'immediate'
              : params.pendingDeletionBlockIds.has(owner.blockId) ? 'pending' : null,
        )}`);
      }
      const admitted = isUserAnnotation(existing) ? admitUserAnnotationChanges(existing, annotation) : annotation;
      if (!annotationsEqual(admitted, annotation)) altered.push(annotation.id);
      if (!annotationsEqual(existing, admitted)) {
        updates.push({ blockId: block.blockId, annotation: admitted });
      }
    }

    if (!params.pendingDeletionBlockIds.has(block.blockId)) {
      for (const annotation of current) {
        if (targetIds.has(annotation.id)) continue;
        if (isUserAnnotation(annotation) && !params.withdrawnBlockIds.has(block.blockId)) {
          omitted.push(annotation.id);
        } else {
          deletions.push({ blockId: block.blockId, annotationId: annotation.id });
        }
      }
    }
    for (const comment of targetComments) {
      if (comment.parsed.kind === 'plain') {
        creations.push({ blockId: block.blockId, content: comment.parsed.draft.content });
      }
    }
  }

  const commentOnNewBlock = params.annotationComments.find(
    comment => comment.targetBlockIndex >= params.currentBlocks.length
  );
  if (commentOnNewBlock) {
    throw new Error(
      '[MarkdownAnnotation] 新增正文块尚处于 Revision pending，不能在接受前承载批注。'
    );
  }

  return { creations, updates, deletions, retainedUserAnnotations: { omitted, altered } };
}
