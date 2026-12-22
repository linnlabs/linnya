import { describe, expect, it } from 'vitest';
import {
  encodeMarkdownAnnotationComment,
  encodeMarkdownEmptyBlockAnnotationAnchorComment,
} from '@app/schemas';
import { planMarkdownBlocks } from '../../normalization';
import { flattenMarkdownDocumentBlocks } from '../../../shared';
import { planMarkdownFileAnnotationChanges } from './planMarkdownFileAnnotationChanges';

const annotation = {
  id: 'annotation-1',
  content: '原批注',
  author: 'AI',
  state: 'confirmed' as const,
  createdAt: '2026-09-04T00:00:00.000Z',
  updatedAt: '2026-09-04T00:00:00.000Z',
  resolvedAt: null,
  replies: [],
  meta: { source: 'agent' as const },
};

const currentDocument = {
  type: 'doc' as const,
  content: [{
    type: 'rootBlock',
    attrs: { id: 'root-1', annotations: [annotation] },
    content: [{ type: 'paragraphBlock', content: [{ type: 'text', text: '正文' }] }],
  }],
};

const currentBlocks = flattenMarkdownDocumentBlocks(currentDocument);

const retainedUserAnnotations = { omitted: [], altered: [] };

describe('planMarkdownFileAnnotationChanges', () => {
  it('保留 canonical 批注，并把普通 comment 规划成新增', async () => {
    const planned = await planMarkdownBlocks(
      `正文\n\n${encodeMarkdownAnnotationComment(annotation)}\n\n<!-- 新批注 -->`
    );

    expect(planMarkdownFileAnnotationChanges({
      currentDocument,
      currentBlocks,
      annotationComments: planned.annotationComments,
      pendingDeletionBlockIds: new Set(),
      withdrawnBlockIds: new Set(),
    })).toEqual({
      creations: [{ blockId: 'root-1', content: '新批注' }],
      updates: [],
      deletions: [],
      retainedUserAnnotations,
    });
  });

  it('以稳定 ID 识别 Agent 批注的内容编辑', async () => {
    const edited = { ...annotation, content: '修改后的批注' };
    const planned = await planMarkdownBlocks(
      `正文\n\n${encodeMarkdownAnnotationComment(edited)}`
    );

    expect(planMarkdownFileAnnotationChanges({
      currentDocument,
      currentBlocks,
      annotationComments: planned.annotationComments,
      pendingDeletionBlockIds: new Set(),
      withdrawnBlockIds: new Set(),
    })).toEqual({
      creations: [],
      updates: [{ blockId: 'root-1', annotation: edited }],
      deletions: [],
      retainedUserAnnotations,
    });
  });

  it('Agent 批注从 Markdown 消失时规划为删除', async () => {
    const planned = await planMarkdownBlocks('正文');
    expect(planMarkdownFileAnnotationChanges({
      currentDocument,
      currentBlocks,
      annotationComments: planned.annotationComments,
      pendingDeletionBlockIds: new Set(),
      withdrawnBlockIds: new Set(),
    })).toEqual({
      creations: [],
      updates: [],
      deletions: [{ blockId: 'root-1', annotationId: 'annotation-1' }],
      retainedUserAnnotations,
    });
  });

  it('keeps an empty block annotation bound to its empty body slot', async () => {
    const emptyDocument = {
      type: 'doc' as const,
      content: [{
        type: 'rootBlock',
        attrs: { id: 'root-empty', annotations: [annotation] },
        content: [{
          type: 'baseBlock',
          attrs: { id: 'block-empty', blockType: 'base' },
          content: [],
        }],
      }],
    };
    const planned = await planMarkdownBlocks([
      encodeMarkdownEmptyBlockAnnotationAnchorComment(),
      encodeMarkdownAnnotationComment(annotation),
    ].join('\n\n'));

    expect(planMarkdownFileAnnotationChanges({
      currentDocument: emptyDocument,
      currentBlocks: flattenMarkdownDocumentBlocks(emptyDocument, { includeAnnotations: false }),
      annotationComments: planned.annotationComments,
      pendingDeletionBlockIds: new Set(),
      withdrawnBlockIds: new Set(),
    })).toEqual({ creations: [], updates: [], deletions: [], retainedUserAnnotations });
  });

  it('拒绝用手写 canonical 身份创建批注', async () => {
    const unknown = { ...annotation, id: 'annotation-unknown' };
    const planned = await planMarkdownBlocks(
      `正文\n\n${encodeMarkdownAnnotationComment(unknown)}`
    );
    expect(() => planMarkdownFileAnnotationChanges({
      currentDocument,
      currentBlocks,
      annotationComments: planned.annotationComments,
      pendingDeletionBlockIds: new Set(),
      withdrawnBlockIds: new Set(),
    })).toThrow('未知 canonical 批注');
  });
});
