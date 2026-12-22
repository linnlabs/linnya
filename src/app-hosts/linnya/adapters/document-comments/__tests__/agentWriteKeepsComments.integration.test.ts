import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkspaceMarkdownNode } from '@linnya/markdown-document-core/workspace-schema';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { pluginWorkspaceVfsNodeTypeAccessPolicy } from 'src/app-hosts/linnya/plugin-registry/pluginWorkspaceVfsNodeTypeAccessPolicy';
import { readWorkspaceVfsNode } from 'src/features/workspace/vfs/orchestration/readWorkspaceVfsNode';
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool';
import type { ToolContext } from 'src/tools/types';
import { AGENT, createCommentTestHost, type CommentTestHost } from './commentTestHost';

let host: CommentTestHost;
let documentId: string;

const inline = (text: string) => [{ type: 'text', text }];
const paragraph = (id: string, text: string): WorkspaceMarkdownNode => ({
  type: 'rootBlock', attrs: { id }, content: [{ type: 'baseBlock', attrs: { id: `${id}-inner` }, content: inline(text) }],
});
const listItem = (id: string, text: string): WorkspaceMarkdownNode => ({
  type: 'rootBlock', attrs: { id },
  content: [{ type: 'listItemBlock', attrs: { id: `${id}-inner`, listType: 'ordered', level: 0 }, content: inline(text) }],
});

const store = () => createMarkdownDocumentStore(host.db());
const comment = (commentId: string, part: string) =>
  host.apply(documentId, { type: 'create', commentId, part, quote: null, body: `评论 ${commentId}` });
const states = async () => (await host.list(documentId)).map(thread => [thread.id, thread.anchor]);

function edit(old_string: string, new_string: string): Promise<string> {
  const context: ToolContext = {
    databaseService: host.databaseService(), workspaceService: host.workspace(),
    workspaceProjectId: host.projectId, conversationId: 'conversation',
  };
  return new EditFileTool().run({ locator: 'workspace:/方案.md', old_string, new_string }, context);
}

/** Agent 看到的全文：待确认的修改和批注都在里面。 */
async function currentText(): Promise<string> {
  const result = await readWorkspaceVfsNode({
    db: host.db(), projectId: host.projectId, inode: documentId, maxChars: 100_000,
    nodeTypeAccessPolicy: pluginWorkspaceVfsNodeTypeAccessPolicy,
  });
  if (!result.ok) throw new Error(result.message);
  return result.text;
}

beforeEach(async () => {
  host = createCommentTestHost();
  documentId = host.workspace().createDocument(host.projectId, '方案.md', null, 'document');
  store().createDocument(documentId, { type: 'doc', content: [
    paragraph('p1', '先做访谈。'), listItem('l1', '整理提纲'), paragraph('p2', '预算待定。'),
  ] });
  await comment('on-p1', 'p1');
  await comment('on-l1', 'l1');
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  host.dispose();
});

describe('Agent 按文件改 Markdown 时，用户的评论', () => {
  it('段落有待确认的修改时，接着改别处或再改这一段，评论都还在', async () => {
    await edit('先做访谈', '先做问卷');
    await edit('整理提纲', '整理问题');
    await edit('预算待定', '预算十万');
    await edit('先做问卷', '先做走访');

    expect(await states()).toEqual([['on-p1', 'current'], ['on-l1', 'current']]);
    await host.apply(documentId, { type: 'reply', threadId: 'on-p1', commentId: 'r1', body: '已改成走访' }, AGENT);
    await edit('预算十万', '预算五万');
    expect((await host.list(documentId))[0]?.replies.map(reply => reply.id)).toEqual(['r1']);
  });

  it('提议删除整段时评论先留着，拒绝删除后段落和评论都在', async () => {
    const before = store().getDocument(documentId);
    await edit('预算待定。', '预算十万。');
    const text = await currentText();
    const start = text.indexOf('先做访谈');
    await edit(text.slice(start, text.indexOf('1. 整理提纲')), '');
    expect(store().getPendingRevisions(documentId).find(row => row.target_block_id === 'p1')?.operation).toBe('delete');
    await edit('预算十万', '预算五万');

    store().clearPendingRevision(documentId, 'p1');
    expect(await states()).toEqual([['on-p1', 'current'], ['on-l1', 'current']]);
    expect(store().getDocument(documentId).content[0]).toEqual(before.content[0]);
  });
});
