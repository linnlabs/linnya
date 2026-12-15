import { describe, expect, it } from 'vitest';
import type { ParsedNode, TextNode } from 'stream-markdown-parser';

import { reconcileStreamingMarkdownNodes } from './reconcileStreamingMarkdownNodes';

function text(raw: string): TextNode {
  return { type: 'text', raw, content: raw };
}

describe('reconcileStreamingMarkdownNodes', () => {
  it('preserves completed top-level node identity for append-only Markdown', () => {
    const stable = text('stable paragraph');
    const active = text('tail');
    const nextStable = text('stable paragraph');
    const nextActive = text('tail grows');

    const result = reconcileStreamingMarkdownNodes({
      previousMarkdown: 'stable paragraph\n\ntail',
      nextMarkdown: 'stable paragraph\n\ntail grows',
      previousNodes: [stable, active],
      nextNodes: [nextStable, nextActive],
      contentJustCompleted: false,
    });

    expect(result[0]).toBe(stable);
    expect(result[1]).toBe(nextActive);
  });

  it('does not reuse nodes when content is replaced instead of appended', () => {
    const previous = text('same visible block');
    const replacement = text('same visible block');

    const result = reconcileStreamingMarkdownNodes({
      previousMarkdown: 'old prefix\n\nsame visible block',
      nextMarkdown: 'new prefix\n\nsame visible block',
      previousNodes: [previous],
      nextNodes: [replacement],
      contentJustCompleted: false,
    });

    expect(result[0]).toBe(replacement);
  });

  it('requires both node type and raw source to match', () => {
    const previous = text('same raw');
    const differentType: ParsedNode = {
      type: 'paragraph',
      raw: 'same raw',
      children: [],
    };

    const result = reconcileStreamingMarkdownNodes({
      previousMarkdown: 'same raw',
      nextMarkdown: 'same raw plus',
      previousNodes: [previous],
      nextNodes: [differentType],
      contentJustCompleted: false,
    });

    expect(result[0]).toBe(differentType);
  });

  it('replaces the last block when completion changes how its tail reads', () => {
    // 流式时文末未闭合的 `**` 显示为加粗；写完后同一段 raw 要按原文显示，不能沿用旧节点。
    const stable = text('stable paragraph');
    const streamingTail: ParsedNode = {
      type: 'paragraph',
      raw: 'limit 2**32',
      children: [text('limit 2'), { type: 'strong', raw: '**32**', children: [text('32')] }],
    };
    const completeTail: ParsedNode = { type: 'paragraph', raw: 'limit 2**32', children: [text('limit 2**32')] };

    const result = reconcileStreamingMarkdownNodes({
      previousMarkdown: 'stable paragraph\n\nlimit 2**32',
      nextMarkdown: 'stable paragraph\n\nlimit 2**32',
      previousNodes: [stable, streamingTail],
      nextNodes: [text('stable paragraph'), completeTail],
      contentJustCompleted: true,
    });

    expect(result[0]).toBe(stable);
    expect(result[1]).toBe(completeTail);
  });

  it('keeps the last block object when completion does not change it', () => {
    const tail = text('finished sentence');

    const result = reconcileStreamingMarkdownNodes({
      previousMarkdown: 'finished sentence',
      nextMarkdown: 'finished sentence',
      previousNodes: [tail],
      nextNodes: [text('finished sentence')],
      contentJustCompleted: true,
    });

    expect(result[0]).toBe(tail);
  });
});
