import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DOCUMENT_COMMENT_INLINE_ATOM,
  type ConversationExternalSender,
  type DocumentCommentAuthor,
  type DocumentCommentThread,
} from '@app/schemas';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
  type DocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { createWorkspaceDocumentCommentOperations } from '../../../adapters/document-comments/createWorkspaceDocumentCommentOperations';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';
import { generateRefId } from 'src/shared/utils/refIdGenerator';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { invokePluginCliContribution } from '../../plugin-cli-shell-bridge';
import { createCoreCli } from '../orchestration/createCoreCli';

const block = (id: string, content: unknown): unknown => ({
  type: 'rootBlock', attrs: { id }, content: [content],
});
const paragraph = (id: string, text: string): unknown => block(id, {
  type: 'baseBlock', attrs: { id: `${id}-inner` }, content: text ? [{ type: 'text', text }] : [],
});
const doc = (...content: readonly unknown[]) => ({ type: 'doc', content });

let directory: string;
let database: DatabaseService;
let db: Database.Database;
let projectId: string;
let otherProjectId: string;
let documentId: string;
let pluginEnabled: boolean;
let cards: Map<string, { label: string; text: string | null; order: number }>;
let registeredHook: DocumentTypeBackendHook | undefined;
const publish = vi.fn();
let invocationCounter = 0;

function permission(level: 'read_only' | 'standard' = 'standard') {
  return createCommandRunPermissionSnapshot({
    settings: {
      schema_version: 1,
      kind: 'command_permission_settings',
      revision: 1,
      permission_level: level,
      internal_data_access: 'allowed',
      external_command_approval: 'user_only',
      gui_control: 'denied',
      local_ipc_control: 'denied',
      process_lifecycle: 'terminate_with_run',
    },
    rootAgentRunId: CommandAgentRunIdSchema.parse('run-default'),
    capturedAtMs: 100,
  });
}

function runCore(
  argv: readonly string[],
  options: {
    readonly agentRunId?: string;
    readonly level?: 'read_only' | 'standard';
    readonly externalSender?: ConversationExternalSender;
    readonly maxOutputCharacters?: number;
  } = {},
) {
  const cli = createCoreCli(
    db,
    options.maxOutputCharacters ?? 4000,
    createNodePhysicalFileReader(),
    createVisionForegroundMask(),
    { runs: { readCandidates: async () => new Map() }, approvals: { readControlPending: () => [] } },
    { environment: options.externalSender ? 'terminal' : 'agent_shell' },
  );
  const snapshot = permission(options.level);
  const agentRunId = options.agentRunId ?? 'run-default';
  if (options.externalSender) {
    db.prepare('UPDATE runs SET metadata_json = ? WHERE id = ?')
      .run(JSON.stringify({ externalSender: options.externalSender }), agentRunId);
  }
  return invokePluginCliContribution({
    target: { kind: 'core' },
    argv,
    scope: {
      conversationId: 'conv-1',
      agentRunId,
      conversationRoot: directory,
      invocationIdPrefix: `comments-${invocationCounter += 1}`,
      permission: {
        internalDataAccess: snapshot.internal_data_access,
        effectiveLevel: snapshot.permission_level,
      },
      permissionSubject: 'this Shell execution',
      hostInference: { status: 'unavailable', reason: 'test' },
      signals: [],
      ...(options.externalSender ? { externalSender: options.externalSender } : {}),
    },
    dependencies: {
      coreCli: cli,
      resolveCli: () => undefined,
      readConversationProjectId: async () => projectId,
      internalDataContext: Object.freeze({ databaseService: Object.freeze({ getDb: () => db }) }),
      createInvocationId: () => `inv-${invocationCounter += 1}`,
    },
  });
}

function parseError(stderr: string): { code: string; message: string } {
  return (JSON.parse(stderr) as { error: { code: string; message: string } }).error;
}

function addedId(stdout: string): string {
  const match = /已添加 (\S+)/u.exec(stdout);
  if (!match?.[1]) throw new Error(`missing added id in: ${stdout}`);
  return match[1];
}

function replyIdOf(stdout: string): string {
  const match = /已回复 (\S+)/u.exec(stdout);
  if (!match?.[1]) throw new Error(`missing reply id in: ${stdout}`);
  return match[1];
}

function operations() {
  return createWorkspaceDocumentCommentOperations({
    databaseService: { getDb: () => db },
    publisher: { publish },
    projectId,
  });
}

async function seedComment(input: {
  readonly commentId: string;
  readonly part: string;
  readonly quoteText?: string | null;
  readonly body?: string;
  readonly author?: DocumentCommentAuthor;
  readonly document?: string;
}) {
  const target = input.document ?? documentId;
  const located = await operations().locate(target, input.part, input.quoteText ?? null);
  if (located.status !== 'located') throw new Error(`seed location failed: ${located.status}`);
  const result = await operations().apply(target, {
    type: 'create',
    commentId: input.commentId,
    part: located.part,
    quote: located.quote,
    body: input.body ?? `评论 ${input.commentId}`,
  }, input.author ?? { kind: 'user' });
  if (!result.success) throw new Error(`seed failed: ${result.code}`);
  return result.threads[0]!;
}

async function listThreads(document = documentId): Promise<DocumentCommentThread[]> {
  const result = await operations().list(document);
  if (!result.success) throw new Error(result.code);
  return [...result.threads];
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-comments-cli-'));
  database = new DatabaseService(join(directory, 'workspace.sqlite'));
  database.initialize();
  db = database.getDb();
  db.pragma('foreign_keys = ON');
  installWorkspaceMutationPublisher(publish);
  const projects = createProjectLifecycle(db);
  projectId = projects.create({ name: '项目' });
  otherProjectId = projects.create({ name: '别的项目' });
  const workspace = new WorkspaceService(db);
  documentId = workspace.createDocument(projectId, 'notes.md');
  workspace.createDocument(otherProjectId, 'secret.md');
  const referenceTargetId = workspace.createDocument(projectId, 'target.md');
  const trashedId = workspace.createDocument(projectId, 'trashed.md');
  workspace.deleteNode(trashedId);
  workspace.createDocument(projectId, '卡片', null, 'card_fixture');
  workspace.createDocument(projectId, 'rawdoc', null, 'unsupported_fixture');

  const markdown = createMarkdownDocumentStore(db);
  markdown.createDocument(documentId, doc(
    paragraph('p1', '先做访谈，再写方案。先做访谈的原因见附录。'),
    block('p2', {
      type: 'baseBlock', attrs: { id: 'p2-inner' }, content: [
        { type: 'text', text: '第一行' },
        { type: 'hardBreak' },
        { type: 'text', text: '第二行，见 ' },
        { type: 'documentReference', attrs: { documentId: referenceTargetId, referenceId: 'ref-1' } },
        { type: 'text', text: ' 与 ' },
        { type: 'inlineLatex', attrs: { latexSource: 'x^2' } },
        { type: 'text', text: ' 结论' },
      ],
    }),
    paragraph('p3', '预算待定，周期三个月。'),
  ));

  pluginEnabled = true;
  cards = new Map([
    ['card-1', { label: '第一张', text: '先做访谈，再写方案。', order: 1 }],
    ['card-2', { label: '第二张', text: '预算待定', order: 2 }],
  ]);
  registeredHook = {
    docType: 'card_fixture',
    displayName: '卡片',
    isEnabled: () => pluginEnabled,
    comments: {
      describeParts: ({ parts }) => parts.flatMap(part => {
        const card = cards.get(part);
        return card ? [{ part, ...card }] : [];
      }),
    },
  };
  registerDocumentTypeBackendHook(registeredHook);

  db.prepare('INSERT INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, ?, ?, ?)')
    .run('conv-1', '测试对话', projectId, 1, 1);
  const insertRun = db.prepare('INSERT INTO runs (id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insertRun.run('run-default', 'conv-1', 'agent', 'running', null, 'default', 1);
  insertRun.run('run-default-child', 'conv-1', 'agent', 'running', 'run-default', 'research_source_review_v1', 2);
  insertRun.run('run-research', 'conv-1', 'agent', 'running', null, 'research_v1', 1);
  insertRun.run('run-research-child', 'conv-1', 'agent', 'running', 'run-research', 'research_source_review_v1', 2);
});

afterEach(async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  if (registeredHook) unregisterDocumentTypeBackendHook('card_fixture', registeredHook);
  registeredHook = undefined;
  clearWorkspaceMutationPublisherForTesting();
  database.close();
  rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('Core CLI linnya comments', () => {
  it('应用内 Agent 列出、查看、回复、评论几个字和整段、删自己的；删别人的和带别人回复的都被拒绝', async () => {
    const userThread = await seedComment({ commentId: 'user-1', part: 'p1', quoteText: '再写方案', body: '用户的问题' });
    const userWhole = await seedComment({ commentId: 'user-2', part: 'p3', body: '整段的问题' });

    const list = await runCore(['comments', 'list', 'workspace:/notes.md']);
    expect(list.exitCode).toBe(0);
    expect(list.stdout).toContain('user-1');
    expect(list.stdout).toContain('段落「再写方案」');
    expect(list.stdout).toContain('用户');
    expect(list.stdout).toContain('0 条回复');

    const shown = await runCore(['comments', 'show', 'workspace:/notes.md', 'user-1', '--json']);
    expect(shown.exitCode).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({ id: 'user-1', body: '用户的问题', anchor: 'current' });

    const replied = await runCore(['comments', 'reply', 'workspace:/notes.md', 'user-1', '--text', '已核对原文\n可以补充来源']);
    expect(replied.exitCode).toBe(0);
    const replyId = replyIdOf(replied.stdout);
    const afterReply = await listThreads();
    expect(afterReply.find(thread => thread.id === 'user-1')?.replies[0]).toMatchObject({
      id: replyId, body: '已核对原文\n可以补充来源',
      author: { kind: 'agent', agentId: null, name: 'Linnya Agent', conversationId: 'conv-1' },
    });

    const addedQuote = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', '#aZ3kP9', '--quote', '再写方案', '--text', '只评论这几个字',
    ]);
    expect(addedQuote.exitCode).toBe(1);
    expect(parseError(addedQuote.stderr).code).toBe('part_not_found');
    const p1Ref = generateRefId('p1');
    const addedByShort = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', p1Ref, '--quote', '再写方案', '--text', '只评论这几个字',
    ]);
    expect(addedByShort.exitCode).toBe(0);
    const quoteId = addedId(addedByShort.stdout);
    const quoteThread = (await listThreads()).find(thread => thread.id === quoteId);
    expect(quoteThread).toMatchObject({
      body: '只评论这几个字',
      target: { part: 'p1', quote: { text: '再写方案' }, excerpt: '再写方案' },
      author: { kind: 'agent', agentId: null, name: 'Linnya Agent', conversationId: 'conv-1' },
    });

    const addedWhole = await runCore(['comments', 'add', 'workspace:/notes.md', '--at', 'p3', '--text', '整段都看一下']);
    expect(addedWhole.exitCode).toBe(0);
    const wholeId = addedId(addedWhole.stdout);
    expect((await listThreads()).find(thread => thread.id === wholeId)?.target.quote).toBeNull();

    // 删自己的整段评论可以；删用户写的、删自己开头但有别人回复的都被拒绝且数据不变。
    expect((await runCore(['comments', 'delete', 'workspace:/notes.md', wholeId])).exitCode).toBe(0);
    const before = await listThreads();
    const deleteUser = await runCore(['comments', 'delete', 'workspace:/notes.md', 'user-2']);
    expect(deleteUser.exitCode).toBe(1);
    expect(parseError(deleteUser.stderr).code).toBe('not_allowed');

    const ownWithReply = await runCore(['comments', 'add', 'workspace:/notes.md', '--at', 'p3', '--text', 'Agent 开头']);
    const ownWithReplyId = addedId(ownWithReply.stdout);
    await operations().apply(documentId, {
      type: 'reply', threadId: ownWithReplyId, commentId: 'user-reply-on-agent', body: '用户回复',
    }, { kind: 'user' });
    const beforeRefusal = await listThreads();
    const deleteOwnWithOthersReply = await runCore(['comments', 'delete', 'workspace:/notes.md', ownWithReplyId]);
    expect(deleteOwnWithOthersReply.exitCode).toBe(1);
    expect(parseError(deleteOwnWithOthersReply.stderr).code).toBe('not_allowed');
    expect(await listThreads()).toEqual(beforeRefusal);
    expect(before.some(thread => thread.id === 'user-2')).toBe(true);
    expect(userThread.id).toBe('user-1');
    expect(userWhole.id).toBe('user-2');
  });

  it('子任务写的评论记在发起它的 Agent 名下；默认 Agent 与具名 Agent 名字来自注册表', async () => {
    const result = await runCore(
      ['comments', 'add', 'workspace:/notes.md', '--at', 'p1', '--text', '子任务写的'],
      { agentRunId: 'run-research-child' },
    );
    expect(result.exitCode).toBe(0);
    const id = addedId(result.stdout);
    const thread = (await listThreads()).find(item => item.id === id);
    expect(thread?.author).toEqual({
      kind: 'agent', agentId: 'research_v1', name: '研究', conversationId: 'conv-1',
    });
    const child = await runCore(
      ['comments', 'add', 'workspace:/notes.md', '--at', 'p3', '--text', '默认 Agent 的子任务'],
      { agentRunId: 'run-default-child' },
    );
    const childId = addedId(child.stdout);
    expect((await listThreads()).find(item => item.id === childId)?.author).toEqual({
      kind: 'agent', agentId: null, name: 'Linnya Agent', conversationId: 'conv-1',
    });
  });

  it('外部调用方：带名字的能删自己的，删不了别人的；没带名字的能写不能删', async () => {
    const named = await runCore(
      ['comments', 'add', 'workspace:/notes.md', '--at', 'p1', '--text', 'Codex 写的'],
      { externalSender: { entry: 'linnya_cli', name: 'Codex' } },
    );
    expect(named.exitCode).toBe(0);
    const namedId = addedId(named.stdout);
    expect((await listThreads()).find(thread => thread.id === namedId)?.author).toEqual({
      kind: 'external', name: 'Codex', conversationId: 'conv-1',
    });
    const other = await runCore(
      ['comments', 'add', 'workspace:/notes.md', '--at', 'p3', '--text', 'Claude 写的'],
      { externalSender: { entry: 'linnya_cli', name: 'Claude Code' } },
    );
    const otherId = addedId(other.stdout);
    const denied = await runCore(
      ['comments', 'delete', 'workspace:/notes.md', otherId],
      { externalSender: { entry: 'linnya_cli', name: 'Codex' } },
    );
    expect(denied.exitCode).toBe(1);
    expect(parseError(denied.stderr).code).toBe('not_allowed');
    expect((await runCore(
      ['comments', 'delete', 'workspace:/notes.md', namedId],
      { externalSender: { entry: 'linnya_cli', name: 'Codex' } },
    )).exitCode).toBe(0);

    const unnamed = await runCore(
      ['comments', 'add', 'workspace:/notes.md', '--at', 'p1', '--text', '没报名字'],
      { externalSender: { entry: 'linnya_cli' } },
    );
    expect(unnamed.exitCode).toBe(0);
    const unnamedId = addedId(unnamed.stdout);
    expect((await listThreads()).find(thread => thread.id === unnamedId)?.author).toEqual({
      kind: 'external', name: null, conversationId: 'conv-1',
    });
    const unnamedDelete = await runCore(
      ['comments', 'delete', 'workspace:/notes.md', unnamedId],
      { externalSender: { entry: 'linnya_cli' } },
    );
    expect(unnamedDelete.exitCode).toBe(1);
    expect(parseError(unnamedDelete.stderr).code).toBe('not_allowed');
    expect((await listThreads()).some(thread => thread.id === unnamedId)).toBe(true);
  });

  it('--quote 找不到、出现多次、跨行、含引用或公式都能说明或定位', async () => {
    const notFound = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', 'p1', '--quote', '不存在的原文', '--text', 'x',
    ]);
    expect(notFound.exitCode).toBe(1);
    expect(parseError(notFound.stderr)).toMatchObject({ code: 'quote_not_found' });
    expect(parseError(notFound.stderr).message).toContain('找不到原文');

    const ambiguous = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', 'p1', '--quote', '先做访谈', '--text', 'x',
    ]);
    expect(ambiguous.exitCode).toBe(1);
    const ambiguousError = parseError(ambiguous.stderr);
    expect(ambiguousError.code).toBe('quote_not_found');
    expect(ambiguousError.message).toContain('2 处');
    expect(ambiguousError.message).toContain('写长一点');

    const crossLine = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', 'p2', '--quote', '第一行\n第二行', '--text', '跨行',
    ]);
    expect(crossLine.exitCode).toBe(0);
    const crossId = addedId(crossLine.stdout);
    expect((await listThreads()).find(thread => thread.id === crossId)?.target.quote?.text).toBe('第一行\n第二行');

    const withAtoms = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', 'p2',
      '--quote', `见 ${DOCUMENT_COMMENT_INLINE_ATOM} 与 ${DOCUMENT_COMMENT_INLINE_ATOM} 结论`,
      '--text', '引用和公式',
    ]);
    expect(withAtoms.exitCode).toBe(0);
    const atomId = addedId(withAtoms.stdout);
    expect((await listThreads()).find(thread => thread.id === atomId)?.target.quote?.text)
      .toBe(`见 ${DOCUMENT_COMMENT_INLINE_ATOM} 与 ${DOCUMENT_COMMENT_INLINE_ATOM} 结论`);
  });

  it('--quote 可以照抄 read_file 里看到的 Markdown 写法，存下的是去掉标记的原文', async () => {
    const markdown = createMarkdownDocumentStore(db);
    const content = markdown.getEditorSnapshot(documentId).content;
    const p1 = content.content.find(item => item.attrs?.id === 'p1');
    const inner = p1?.content?.[0];
    if (!inner) throw new Error('missing p1');
    inner.content = [
      { type: 'text', text: '结论 ' },
      { type: 'text', text: '很重要', marks: [{ type: 'bold' }] },
      { type: 'text', text: '，见 ' },
      { type: 'text', text: 'foo()', marks: [{ type: 'code' }] },
      { type: 'text', text: ' 一节' },
    ];
    markdown.updateDocument(documentId, content);

    const added = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', generateRefId('p1'),
      '--quote', '**很重要**', '--text', '照抄带标记的原文',
    ]);
    expect(added.exitCode).toBe(0);
    const id = addedId(added.stdout);
    const thread = (await listThreads()).find(item => item.id === id);
    expect(thread?.target.quote?.text).toBe('很重要');
  });

  it('文档不在当前项目、已进回收站、类型不支持评论、插件停用都给出对应失败', async () => {
    const crossProject = await runCore(['comments', 'list', 'workspace:/secret.md']);
    expect(crossProject.exitCode).toBe(1);
    expect(parseError(crossProject.stderr).code).toBe('document_not_found');

    const trashed = await runCore(['comments', 'list', 'workspace:/trashed.md']);
    expect(trashed.exitCode).toBe(1);
    expect(parseError(trashed.stderr).code).toBe('document_not_found');

    const unsupported = await runCore(['comments', 'list', 'workspace:/rawdoc']);
    expect(unsupported.exitCode).toBe(1);
    expect(parseError(unsupported.stderr).code).toBe('comments_unavailable');

    pluginEnabled = false;
    const disabled = await runCore(['comments', 'list', 'workspace:/卡片']);
    expect(disabled.exitCode).toBe(1);
    expect(parseError(disabled.stderr).code).toBe('comments_unavailable');
    pluginEnabled = true;
    expect((await runCore(['comments', 'list', 'workspace:/卡片'])).exitCode).toBe(0);
  });

  it('内容已删除、原文已改动的评论在列表里写清楚', async () => {
    const card = await runCore(['comments', 'add', 'workspace:/卡片', '--at', 'card-1', '--quote', '再写方案', '--text', '卡片评论']);
    expect(card.exitCode).toBe(0);
    const cardId = addedId(card.stdout);
    await seedComment({ commentId: 'md-changed', part: 'p1', quoteText: '再写方案', document: documentId });

    cards.set('card-1', { label: '第一张', text: '先做访谈，再写初稿。', order: 1 });
    const changed = await runCore(['comments', 'list', 'workspace:/卡片', '--all']);
    expect(changed.stdout).toContain(cardId);
    expect(changed.stdout).toContain('原文已改动');

    cards.delete('card-1');
    const deleted = await runCore(['comments', 'list', 'workspace:/卡片', '--all']);
    expect(deleted.stdout).toContain(cardId);
    expect(deleted.stdout).toContain('内容已删除');

    const markdown = createMarkdownDocumentStore(db);
    const content = markdown.getEditorSnapshot(documentId).content;
    const p1 = content.content.find(item => item.attrs?.id === 'p1')!;
    const textNode = p1.content?.[0]?.content?.[0];
    if (!textNode) throw new Error('missing text');
    textNode.text = '先做访谈，再写初稿。先做访谈的原因见附录。';
    markdown.updateDocument(documentId, content);
    const changedMarkdown = await runCore(['comments', 'list', 'workspace:/notes.md']);
    expect(changedMarkdown.stdout).toContain('md-changed');
    expect(changedMarkdown.stdout).toContain('原文已改动');
  });

  it('只读档的 Shell 执行 reply 被拒绝并提示怎样申请写权限；列表和查看仍可用', async () => {
    await seedComment({ commentId: 'user-ro', part: 'p1', body: '只读也要能看' });
    expect((await runCore(['comments', 'list', 'workspace:/notes.md'], { level: 'read_only' })).exitCode).toBe(0);
    expect((await runCore(['comments', 'show', 'workspace:/notes.md', 'user-ro'], { level: 'read_only' })).exitCode).toBe(0);
    await expect(runCore(
      ['comments', 'reply', 'workspace:/notes.md', 'user-ro', '--text', '写回复'],
      { level: 'read_only' },
    )).rejects.toThrow(/requires_write_access/u);
  });

  it('输出超过预算时截断并写明还有几条；--json 保留合同字段', async () => {
    for (let index = 0; index < 8; index += 1) {
      await seedComment({ commentId: `budget-${index}`, part: 'p1', body: `正文 ${index} ${'字'.repeat(40)}` });
    }
    const compact = await runCore(['comments', 'list', 'workspace:/notes.md', '--all'], { maxOutputCharacters: 500 });
    expect(compact.exitCode).toBe(0);
    expect(compact.stdout.length).toBeLessThanOrEqual(500);
    expect(compact.stdout).toMatch(/还有 \d+ 条未显示/u);
    const json = await runCore(['comments', 'list', 'workspace:/notes.md', '--all', '--json'], { maxOutputCharacters: 900 });
    expect(json.exitCode).toBe(0);
    const parsed = JSON.parse(json.stdout) as { threads: DocumentCommentThread[]; truncated?: boolean; notice?: string };
    expect(parsed.threads.length).toBeGreaterThan(0);
    expect(parsed).toMatchObject({ truncated: true, notice: expect.stringMatching(/还有 \d+ 条未显示/u) });
  });

  it('正文里有空行、有像条目标题的行时，仍看得出哪里是下一条', async () => {
    const first = await seedComment({ commentId: 'first', part: 'p1', body: '看这里' });
    const list = async () => (await runCore(['comments', 'list', 'workspace:/notes.md'])).stdout.split('\n');
    const heading = (await list())[0]!;
    expect(heading).toContain(first.id);
    await seedComment({ commentId: 'second', part: 'p3', body: `上面说的是：\n\n${heading}\n看这里` });
    const headings = (await list()).filter(line => line && !line.startsWith('  '));
    expect(headings).toHaveLength(2);
    expect(headings[1]).toContain('second');
  });

  it('默认只列未解决，--resolved 和 --all 分开；旧批注 AI 不算默认 Agent 自己写的', async () => {
    const open = await seedComment({ commentId: 'open-one', part: 'p1', body: '未解决' });
    await seedComment({ commentId: 'done-one', part: 'p3', body: '已解决' });
    await operations().apply(documentId, { type: 'set_resolved', threadIds: ['done-one'], resolved: true }, { kind: 'user' });
    const defaultList = await runCore(['comments', 'list', 'workspace:/notes.md']);
    expect(defaultList.stdout).toContain('open-one');
    expect(defaultList.stdout).not.toContain('done-one');
    const resolvedList = await runCore(['comments', 'list', 'workspace:/notes.md', '--resolved']);
    expect(resolvedList.stdout).toContain('done-one');
    expect(resolvedList.stdout).not.toContain('open-one');
    const allList = await runCore(['comments', 'list', 'workspace:/notes.md', '--all']);
    expect(allList.stdout).toContain('open-one');
    expect(allList.stdout).toContain('done-one');

    const markdown = createMarkdownDocumentStore(db);
    const snapshot = markdown.getEditorSnapshot(documentId);
    const content = snapshot.content;
    const p1 = content.content.find(item => item.attrs?.id === 'p1');
    if (!p1) throw new Error('missing p1');
    const at = '2026-01-01T00:00:00.000Z';
    p1.attrs = {
      ...p1.attrs,
      annotations: [{
        id: 'old-ai', content: '旧批注', author: 'AI', state: 'confirmed', createdAt: at, updatedAt: at,
        resolvedAt: null, replies: [], meta: { source: 'agent' },
      }],
    };
    markdown.updateDocument(documentId, content);
    const listed = await runCore(['comments', 'list', 'workspace:/notes.md']);
    expect(listed.stdout).toContain('old-ai');
    expect(listed.stdout).toContain('AI');
    const deleteOld = await runCore(['comments', 'delete', 'workspace:/notes.md', 'old-ai']);
    expect(deleteOld.exitCode).toBe(1);
    expect(parseError(deleteOld.stderr).code).toBe('not_allowed');
    expect((await listThreads()).some(thread => thread.id === 'old-ai')).toBe(true);
    expect(open.id).toBe('open-one');
  });

  it('标为已解决、重新打开、修改、撤回都说明只有用户能做；多行和 --text-file 可用', async () => {
    for (const action of ['resolve', 'reopen', 'edit', 'restore']) {
      const result = await runCore(['comments', action, 'workspace:/notes.md', 'x']);
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain('只有用户');
      expect(result.stderr).not.toContain('Unknown subcommand');
    }
    const file = join(directory, 'long-comment.txt');
    writeFileSync(file, '第一行\n第二行\n第三行', 'utf8');
    const added = await runCore([
      'comments', 'add', 'workspace:/notes.md', '--at', 'p3', '--text-file', 'long-comment.txt',
    ]);
    expect(added.exitCode).toBe(0);
    const id = addedId(added.stdout);
    expect((await listThreads()).find(thread => thread.id === id)?.body).toBe('第一行\n第二行\n第三行');
    const shown = await runCore(['comments', 'show', 'workspace:/notes.md', id]);
    expect(shown.stdout).toContain('第一行');
    expect(shown.stdout).toContain('第三行');
  });
});
