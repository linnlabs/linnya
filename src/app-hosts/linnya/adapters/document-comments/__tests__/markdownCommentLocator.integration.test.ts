import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkspaceMarkdownNode } from '@linnya/markdown-document-core/workspace-schema';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { createMarkdownCommentLocator } from 'src/domains/markdown';
import { createCommentTestHost, type CommentTestHost } from './commentTestHost';

let host: CommentTestHost;
let documentId: string;

const block = (id: string, content: WorkspaceMarkdownNode): WorkspaceMarkdownNode =>
  ({ type: 'rootBlock', attrs: { id }, content: [content] });
const paragraphWith = (id: string, content: WorkspaceMarkdownNode['content']): WorkspaceMarkdownNode =>
  block(id, { type: 'baseBlock', attrs: { id: `${id}-inner` }, content });
const listItem = (id: string, text: string): WorkspaceMarkdownNode =>
  block(id, {
    type: 'listItemBlock',
    attrs: { id: `${id}-inner`, listType: 'bullet', level: 0, marker: '-' },
    content: [{ type: 'text', text }],
  });
const doc = (...content: WorkspaceMarkdownNode[]) => ({ type: 'doc', content });

beforeEach(() => {
  host = createCommentTestHost();
  documentId = host.workspace().createDocument(host.projectId, '方案.md', null, 'document');
  createMarkdownDocumentStore(host.db()).createDocument(documentId, doc(
    paragraphWith('p1', [
      { type: 'text', text: '结论 ' },
      { type: 'text', text: '很重要', marks: [{ type: 'bold' }] },
      { type: 'text', text: '，见 ' },
      { type: 'text', text: 'foo()', marks: [{ type: 'code' }] },
      { type: 'text', text: ' 一节' },
    ]),
    listItem('li', '项目一'),
    paragraphWith('dup', [
      { type: 'text', text: '结论 ' },
      { type: 'text', text: '很重要', marks: [{ type: 'bold' }] },
      { type: 'text', text: '，结论 ' },
      { type: 'text', text: '很重要', marks: [{ type: 'bold' }] },
      { type: 'text', text: '。' },
    ]),
  ));
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  host.dispose();
});

type Locate = Awaited<ReturnType<typeof createMarkdownCommentLocator>>;

function quoteOf(result: Awaited<ReturnType<Locate>>) {
  if (!result.match || result.match.status !== 'ok') throw new Error('expected quote match');
  return result.match.quote;
}

describe('Markdown 评论原文定位', () => {
  it('照抄 Markdown 源文、去掉标记的文字和列表标记都能找到同一处', async () => {
    const locate = await createMarkdownCommentLocator({
      store: createMarkdownDocumentStore(host.db()),
      documentId,
    });

    const marked = await locate('p1', '**很重要**');
    const plain = await locate('p1', '很重要');
    expect(marked.part).toBe('p1');
    expect(quoteOf(marked)).toEqual(quoteOf(plain));
    expect(quoteOf(marked).text).toBe('很重要');

    const code = await locate('p1', '见 `foo()` 一节');
    expect(quoteOf(code).text).toBe('见 foo() 一节');

    const item = await locate('li', '- 项目一');
    expect(quoteOf(item).text).toBe('项目一');

    const missing = await locate('p1', '不存在的字');
    expect(missing.match).toEqual({ status: 'not_found' });

    const ambiguousLiteral = await locate('dup', '很重要');
    expect(ambiguousLiteral.match).toEqual({ status: 'ambiguous', occurrences: 2 });
    const ambiguousMarked = await locate('dup', '**很重要**');
    expect(ambiguousMarked.match).toEqual({ status: 'ambiguous', occurrences: 2 });

    expect(await locate('p1', null)).toEqual({ part: 'p1', match: null });
    await expect(locate('missing', null)).rejects.toMatchObject({ code: 'part_not_found' });
  });
});
