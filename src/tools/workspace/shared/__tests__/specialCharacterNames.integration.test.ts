import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseMarkdownToStructure } from 'stream-markdown-parser';
import {
  ConversationFileLinkResolveRequestSchema,
  WorkspaceGrepResultSchema,
  WorkspaceListFilesResultSchema,
  WorkspaceReadFileResultSchema,
  WorkspaceWriteFileResultSchema,
} from '@app/schemas';
import { createConversationMarkdown } from '@/domains/conversation/ui/message/components/stream/createConversationMarkdown';
import { normalizeMarkdownFileLocatorHref } from '@/domains/conversation/features/resource-link/functions/normalizeMarkdownFileLocatorHref';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read';
import { createConversationFileLinkRuntime } from 'src/app-hosts/linnya/application/file-link';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { attachCitationSourceResolver } from 'src/domains/citation';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/createWorkspaceDocument';
import type { ToolContext } from '../../../types';
import { EditFileTool } from '../../edit_file/EditFileTool';
import { GrepTool } from '../../grep/GrepTool';
import { ListFilesTool } from '../../list_files/ListFilesTool';
import { ReadFileTool } from '../../read_file/ReadFileTool';
import { WriteFileTool } from '../../write_file/WriteFileTool';

const conversationId = 'special-names';
const names = ['C# 笔记.md', 'Why?.md', '50% 方案.md'];

let database: DatabaseService;
let projectId: string;
let workspaceService: WorkspaceService;
let context: ToolContext;
let workDirectory: string;

beforeEach(() => {
  workDirectory = mkdtempSync(join(tmpdir(), 'linnya-special-names-'));
  database = new DatabaseService(':memory:');
  database.initialize();
  const publisher = { publish: () => undefined };
  projectId = createProjectLifecycle(database.getDb()).create({ name: '名称里有特殊字符' });
  workspaceService = new WorkspaceService(database.getDb(), { mutationPublisher: publisher });
  context = {
    databaseService: database,
    workspaceProjectId: projectId,
    conversationId,
    workspaceService,
    workspaceMutationPublisher: publisher,
  };
  attachCitationSourceResolver(context, {
    resolveSources: async () => [],
    resolveSourcesByUrl: async () => [],
  });
});

afterEach(async () => {
  // mutation publisher 在下一 macrotask 核对事务的最终事实。
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  database.close();
  rmSync(workDirectory, { recursive: true, force: true });
});

/** 从界面建文档：不经过地址，和用户在侧栏新建一样。 */
async function createFromSidebar(name: string): Promise<string> {
  const created = await createWorkspaceDocument({
    workspace: workspaceService,
    resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({
      db: database.getDb(), databaseService: database, workspaceService,
    }),
    projectId,
    parentId: null,
    name,
  });
  return created.documentId;
}

async function write(locator: string, content: string) {
  return WorkspaceWriteFileResultSchema.parse(
    JSON.parse(await new WriteFileTool().run({ locator, content }, context)),
  );
}

async function listRoot() {
  return WorkspaceListFilesResultSchema.parse(
    JSON.parse(await new ListFilesTool().run({ locator: 'workspace:/' }, context)),
  ).data.entries;
}

async function read(locator: string): Promise<string> {
  return WorkspaceReadFileResultSchema.parse(
    JSON.parse(await new ReadFileTool().run({ locator }, context)),
  ).observation;
}

/** 对话正文里的一条 Markdown 链接，经过真实解析器后交给链接组件的地址。 */
function clickedLocator(markdownLink: string): string {
  let href: string | undefined;
  JSON.stringify(
    parseMarkdownToStructure(markdownLink, createConversationMarkdown('special-names'), { final: true }),
    (key, value: unknown) => {
      if (key === 'href' && typeof value === 'string') href = value;
      return value;
    },
  );
  const normalized = normalizeMarkdownFileLocatorHref(href ?? '');
  if (!normalized.ok) throw new Error(normalized.reason);
  return normalized.parsed.locator;
}

function fileLinks() {
  database.getDb().prepare(
    'INSERT INTO conversations (conversation_id, project_id, title, created_at, last_event_at) VALUES (?, ?, ?, 1, 1)',
  ).run(conversationId, projectId, '对话');
  return createConversationFileLinkRuntime({
    db: database.getDb(),
    conversationWorkDirectoryAdmission: {
      withAdmission: async (_input, admitted) => admitted({
        identity: deriveConversationWorkDirectoryIdentity(conversationId),
        absolutePath: workDirectory,
        status: 'existing',
      }),
    },
    physicalFileReader: createNodePhysicalFileReader(),
    maxImagePixels: 1_000_000,
  });
}

describe('名称里有 #、? 或 % 的文档', () => {
  it('Agent 列目录、搜索、读取、编辑和覆盖写都能直接用返回的地址', async () => {
    for (const name of names) await createFromSidebar(name);

    const entries = await listRoot();
    expect(entries.map(entry => entry.name).sort()).toEqual([...names].sort());
    expect(entries.map(entry => entry.locator).sort())
      .toEqual(names.map(name => `workspace:/${name}`).sort());

    for (const { locator } of entries) {
      await write(locator, `# 标题\n\n原来的内容 ${locator}`);
      expect(await read(locator)).toContain('原来的内容');
      await new EditFileTool().run(
        { locator, old_string: '原来的内容', new_string: '改过的内容' }, context,
      );
    }

    const found = WorkspaceGrepResultSchema.parse(
      JSON.parse(await new GrepTool().run({ locator: 'workspace:/', pattern: '改过的内容' }, context)),
    );
    expect([...new Set(found.data.matches.map(match => match.locator))].sort())
      .toEqual(entries.map(entry => entry.locator).sort());
  });

  it('Agent 可以按这样的地址新建文档，包括补建的上级文件夹', async () => {
    const created = await write('workspace:/C# 资料/为什么?.md', '# 为什么\n\n正文');
    expect(created.data.locator).toBe('workspace:/C# 资料/为什么?.md');
    expect(await read(created.data.locator)).toContain('正文');
  });

  it.each([
    ['C# 笔记.md', '<workspace:/C# 笔记.md>'],
    ['C# 笔记.md', 'workspace:/C%23%20笔记.md'],
    ['Why?.md', 'workspace:/Why?.md'],
    ['Why?.md', 'workspace:/Why%3F.md'],
    ['50% 方案.md', '<workspace:/50% 方案.md>'],
    ['50% 方案.md', 'workspace:/50%25%20方案.md'],
  ])('对话里点击指向“%s”的链接 %s，打开对应文档', async (name, destination) => {
    const documentId = await createFromSidebar(name);
    const locator = clickedLocator(`[打开](${destination})`);
    const request = ConversationFileLinkResolveRequestSchema.parse({ conversation_id: conversationId, locator });
    expect(await fileLinks().resolve(request)).toMatchObject({
      state: 'ready', kind: 'workspace', document_id: documentId, title: name,
    });
  });

  it('对话工作目录里的真实文件同样可以这样指向', async () => {
    writeFileSync(join(workDirectory, 'C#.md'), '# C#');
    const locator = clickedLocator('[文件](conversation:/C#.md)');
    const request = ConversationFileLinkResolveRequestSchema.parse({ conversation_id: conversationId, locator });
    expect(await fileLinks().resolve(request))
      .toMatchObject({ state: 'ready', kind: 'conversation', file_name: 'C#.md' });
  });
});
