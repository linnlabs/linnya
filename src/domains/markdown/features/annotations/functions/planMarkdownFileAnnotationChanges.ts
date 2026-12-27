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
import type { MarkdownAnnotationWriter } from './agentWrittenAnnotation';
import { admitWrittenAnnotationChanges, canOmitAnnotation } from './admitWrittenAnnotationChanges';

interface JsonNodeLike {
  readonly type?: unknown;
  readonly attrs?: unknown;
}

/** 目标文本想删除或改动、但写入者无权这样做而原样保留的批注编号。 */
export interface RetainedAnnotations {
  readonly omitted: readonly string[];
  readonly altered: readonly string[];
}

export interface MarkdownFileAnnotationChangePlan {
  readonly creations: readonly MarkdownAnnotationCreationDraft[];
  readonly updates: readonly MarkdownAnnotationUpdate[];
  readonly deletions: readonly MarkdownAnnotationDeletion[];
  readonly retainedAnnotations: RetainedAnnotations;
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

/** 错误直接给 Agent 读，要说清这条批注原来在哪、下一步怎么改，不能让它把已有批注当成新批注重建。 */
function describeMisplacedAnnotation(
  target: Pick<FlattenedMarkdownBlock, 'ref'>,
  annotationId: string,
  owner: Pick<FlattenedMarkdownBlock, 'ref'> | undefined,
  ownerAbsent: boolean,
): string {
  if (!owner) {
    return `${target.ref} 里的评论 ${annotationId} 不存在；新增评论请写成普通 HTML 注释。`;
  }
  if (ownerAbsent) {
    return `评论 ${annotationId} 所在的段落 ${owner.ref} 已经不在正文里，它的评论标记却还留着。` +
      '删除或合并段落时，请连同该段的评论标记一起删除后重试；评论随段落的去留处理，不会因此提前删除。';
  }
  return `评论 ${annotationId} 属于段落 ${owner.ref}，不能移到段落 ${target.ref}。` +
    `请把这条评论标记放回 ${owner.ref} 的正文之后再重试。`;
}

/**
 * 把 file-style Markdown 的 comment 字符变化解释为 Annotation 增删改。
 * 普通 comment 只表达新增；canonical envelope 以稳定 ID 表达保留、编辑或删除。
 * 批注变化立即生效，正文删除却要等用户决定。待确认删除的段落在目标文本里本来就不出现，
 * 缺少它的批注不代表要求删除批注；此时先删，用户拒绝后只能找回段落，找不回批注。
 *
 * 谁能删、能改按评论的统一规则。目标文本漏写或改动写入者动不了的批注时不报错，照常写入其余变化，
 * 并返回被保留的编号，由回执告诉 Agent，避免它向用户谎报已删除。
 */
export function planMarkdownFileAnnotationChanges(params: {
  readonly currentDocument: unknown;
  readonly currentBlocks: readonly Pick<FlattenedMarkdownBlock, 'blockId' | 'ref'>[];
  readonly annotationComments: readonly PlannedMarkdownAnnotationComment[];
  readonly writer: MarkdownAnnotationWriter;
  /** 写入前或写入后不在当前稿里的块，其批注跟着段落的去留走，漏写不算删除。 */
  readonly absentBlockIds: ReadonlySet<string>;
  /** 整篇重写时正文已经换掉的块。一条批注都没写出是重写漏带，不当成删除；写出了其余的、只少一条仍是删除。 */
  readonly rewrittenBlockIds: ReadonlySet<string>;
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
        throw new Error(`[MarkdownAnnotation] ${block.ref} 重复声明评论: ${annotation.id}`);
      }
      targetIds.add(annotation.id);
      const existing = currentById.get(annotation.id);
      if (!existing) {
        const owner = ownerByAnnotationId.get(annotation.id);
        throw new Error(`[MarkdownAnnotation] ${describeMisplacedAnnotation(
          block, annotation.id, owner, owner !== undefined && params.absentBlockIds.has(owner.blockId),
        )}`);
      }
      const admitted = admitWrittenAnnotationChanges(params.writer, existing, annotation);
      if (admitted.altered) altered.push(annotation.id);
      if (admitted.annotation !== existing) {
        updates.push({ blockId: block.blockId, annotation: admitted.annotation });
      }
    }

    const droppedInRewrite = params.rewrittenBlockIds.has(block.blockId) && targetIds.size === 0;
    if (!params.absentBlockIds.has(block.blockId)) {
      for (const annotation of current) {
        if (targetIds.has(annotation.id)) continue;
        if (!canOmitAnnotation(params.writer, annotation)) {
          omitted.push(annotation.id);
        } else if (!droppedInRewrite) {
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
      '[MarkdownAnnotation] 新增正文块尚处于 Revision pending，不能在接受前承载评论。'
    );
  }

  return { creations, updates, deletions, retainedAnnotations: { omitted, altered } };
}
