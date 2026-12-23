// @vitest-environment jsdom

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent } from 'vue';
import type { ConversationCitation } from '@app/schemas';
import { registerDocumentType } from '@/app/plugins/documentTypeRegistry';
import { createWorkspaceDocumentExport } from '@/app/layout/orchestration/workspaceDocumentExport';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import type { CreateWorkspaceDocumentArgs } from '@/shared/ipc/workspaceGateway';
import { createMarkdownSerializer } from '@/shared/utils/markdownSerializer';
import { registerWorkspaceDocumentExportPort } from '@/shared/ports/workspaceDocumentExportPort';
import { registerWorkspaceNavigationPort, type WorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { collectMarkdownImages, workspaceMarkdownSchemaLite } from 'src/domains/markdown';
import { createSqliteLocalImageAssetLedger } from 'src/domains/assets/features/local-image-registration';
import { createManagedImageIngress } from 'src/domains/assets/features/managed-image-ingress';
import { collectOrphanManagedImageAssets } from 'src/domains/assets/features/managed-image-maintenance';
import { createManagedImageStoragePaths } from 'src/domains/assets/shared/managed-image-storage';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read';
import { SQLiteEventStore } from 'src/app-hosts/linnya/adapters/persistence/event-store';
import { createConversationRouteLifecycle } from 'src/electron-main/routes/orchestration/createConversationRouteLifecycle';
import { createWorkspaceVerifiedImageLoader } from 'src/features/workspace/assets/shared/verified-image';
import { createProjectLifecycle } from 'src/domains/projects';
import {
  createAvailableConversationImageAdmission,
  createMarkdownDocumentStore,
  readDocumentImageAsset,
} from 'src/app-hosts/linnya/application/markdown-image-assets';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/createWorkspaceDocument';
import { exportAnswersAsDocument } from '../clipboard/richClipboardActions';

const gateway = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: {
    'create-document': gateway.create,
    'list-nodes': async () => ({ success: true, data: [] }),
    'list-vfs-nodes': async () => ({ success: true, data: [] }),
  },
}));

/** 另存走真实的导出用例、文件树创建、宿主落库；只把进程间通信换成直接调用。 */
let database: DatabaseService;
let projectId: string;
let root: string;
/** 对话 conversation-1 的工作目录，回答里的 conversation:/ 图片就在这里。 */
let conversationDirectory: string;
const storeId = '6f9a3c1e-0d52-4a77-9c1b-1f2e3d4c5b6a';
const MAX_IMAGE_BYTES = 64 * 1024;
const openDocument = vi.fn<WorkspaceNavigationPort['openDocument']>();

beforeAll(() => {
  const component = defineComponent({});
  registerDocumentType({
    pluginId: 'platform', nodeType: 'document', activeDocumentType: 'editor', fileSessionType: 'markdown',
    createRequestType: 'document', createBackend: 'workspace-document', surfaceComponent: component,
    iconComponent: component, label: '文档', createLabel: '新建文档', defaultName: '未命名文档',
    iconClass: 'document-icon', createPriority: 1, entityReferences: [{ kind: 'document', uriPattern: 'linnya://document/{documentId}', description: 'Markdown 文档' }],
  });
});

beforeEach(async () => {
  setActivePinia(createPinia());
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-save-answer-'));
  database = new DatabaseService(path.join(root, 'workspace.sqlite'));
  database.initialize();
  const db = database.getDb();
  const events = new SQLiteEventStore(db, true);
  await events.ensureConversation('conversation-1', []);
  const lifecycle = createConversationRouteLifecycle({
    db, eventStore: events, storageRoot: root, artifactsRoot: path.join(root, 'artifacts'),
  });
  conversationDirectory = await lifecycle.workDirectoryAdmission.withAdmission(
    { conversationId: 'conversation-1' }, directory => directory.absolutePath,
  );
  const admitConversationImage = createAvailableConversationImageAdmission({
    db,
    conversationWorkDirectoryAdmission: lifecycle.workDirectoryAdmission,
    physicalFileReader: createNodePhysicalFileReader(),
    managedImageIngress: createManagedImageIngress({
      appDataRoot: root,
      storeId,
      maxImageBytes: MAX_IMAGE_BYTES,
      maxImagePixels: 10_000,
      ledger: createSqliteLocalImageAssetLedger({ db }),
    }),
  });
  projectId = createProjectLifecycle(db).create({ name: '另存验收' });
  gateway.create.mockImplementation(async (args: CreateWorkspaceDocumentArgs) => {
    const workspace = new WorkspaceService(db);
    // 进程间通信只能传可克隆的普通数据；响应式代理混进快照时这里会直接失败。
    const { type: rawType, parentId, ...request } = structuredClone(args);
    const data = await createWorkspaceDocument({
      ...request,
      rawType,
      parentId: parentId ?? null,
      workspace,
      resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({
        db, databaseService: database, workspaceService: workspace, admitConversationImage,
      }),
    });
    return { success: true, data };
  });
  useWorkspaceProjectsStore().markActiveProject(projectId);
  openDocument.mockReset().mockResolvedValue(true);
  const unused = async () => true;
  registerWorkspaceNavigationPort({
    openDocument, openWorkspace: unused, openEmptyProjectFiles: unused, openKnowledgeBase: unused,
    openPluginStore: unused, openProjectOverview: unused, openScheduledTasks: unused, openWorkbench: unused, openCustomAgents: unused, openDocumentTarget: unused,
    openDocumentByNodeType: unused, openConversation: unused, closeWorkspaceDocument: async () => {},
    toggleWorkspacePanePlacement: () => {}, toggleWorkspaceRightPaneVisibility: () => {},
    returnToWorkspace: unused, openDraftConversation: unused,
  });
  registerWorkspaceDocumentExportPort(createWorkspaceDocumentExport());
});

afterEach(async () => {
  // 节点事件在事务结束后的下一任务读取最终状态，先让它收口再关库。
  await new Promise(resolve => { setTimeout(resolve); });
  database.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await fs.rm(root, { recursive: true, force: true });
});

/** 用户重新打开时读到的正文，就是库里这一份。 */
function readSaved(documentId: string | undefined) {
  if (!documentId) throw new Error('Expected a saved document');
  const doc = workspaceMarkdownSchemaLite.nodeFromJSON(createMarkdownDocumentStore(database.getDb()).getDocument(documentId));
  doc.check();
  return doc;
}

const citationSnapshots: ConversationCitation[] = [
  {
    ref: 'iz8bq6',
    index: 1,
    sourceType: 'web',
    url: 'http://127.0.0.1:1/tides',
    docTitle: '合成海岸年鉴',
    snippet: '取得时的来源原文',
    authors: ['Alice', 'Bob'],
    containerTitle: 'Coast Almanac',
    publishedAt: '2026-01-02',
  },
  {
    ref: 'Def567',
    index: 2,
    sourceType: 'knowledge_base',
    docId: 'document-1',
    kbId: 'knowledge-1',
    blockId: 'block-1',
    docTitle: '知识库原件',
    snippet: '块级原文',
  },
];

describe('回答另存为文档（源 Markdown 生成）', () => {
  it('另存为文档的内容等于回答的 Markdown 源，代码块、公式、表格、链接与引用标记完整保留且无界面残留', async () => {
    const sourceMarkdown = [
      '### 潮位记录',
      '',
      '| 站点 | 水位 |',
      '| --- | --- |',
      '| 北岸 | 3 |',
      '| 南岸 | 5 |',
      '',
      '```js',
      'const levels = [3, 5]',
      '```',
      '',
      '$$',
      '\\frac{3+5}{2} = 4',
      '$$',
      '',
      '行内公式 $E=mc^2$ 与示例 `[@iz8bq6]`。',
      '',
      '[打开手册](workspace:/潮位手册.md)',
      '',
      '读数来源 [@iz8bq6] 与 [@Def567]',
    ].join('\n');

    const result = await exportAnswersAsDocument({
      sources: [{ content: sourceMarkdown, turnId: 'turn-1' }],
      conversationId: 'conversation-1',
      findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
      conversationMessage: key => key,
    });

    expect(result).toMatchObject({
      success: true,
      hydrationStats: { total: 2, hydrated: 2, missing: [] },
    });
    const capturedDocNodes: Array<{ type: string; attrs: Record<string, unknown> }> = [];
    const capturedCodeMarkedTexts: string[] = [];
    const capturedLinks: Array<{ text: string; href: unknown }> = [];
    const saved = readSaved(result.documentId);
    saved.descendants(node => {
      if (['codeBlock', 'latexBlock', 'inlineLatex', 'citationNode'].includes(node.type.name)) {
        capturedDocNodes.push({ type: node.type.name, attrs: { ...node.attrs } });
      }
      if (node.isText && node.text) {
        if (node.marks.some(mark => mark.type.name === 'code')) capturedCodeMarkedTexts.push(node.text);
        const linkMark = node.marks.find(mark => mark.type.name === 'link');
        if (linkMark) capturedLinks.push({ text: node.text, href: linkMark.attrs.href });
      }
    });
    const serializedMarkdown = createMarkdownSerializer({ escapeSpecialChars: false }).serialize(saved);

    // 验证结构化块节点真实落地（而非 DOM 文本拼接）。
    expect(capturedDocNodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'codeBlock', attrs: expect.objectContaining({ language: 'js' }) }),
        expect.objectContaining({
          type: 'latexBlock',
          attrs: expect.objectContaining({ latexSource: '\\frac{3+5}{2} = 4' }),
        }),
        expect.objectContaining({
          type: 'inlineLatex',
          attrs: expect.objectContaining({ latexSource: 'E=mc^2' }),
        }),
        expect.objectContaining({
          type: 'citationNode',
          attrs: expect.objectContaining({
            ref: 'iz8bq6',
            sourceType: 'web',
            sourceId: 'http://127.0.0.1:1/tides',
            url: 'http://127.0.0.1:1/tides',
            snippet: '取得时的来源原文',
            title: '合成海岸年鉴',
            authors: ['Alice', 'Bob'],
            containerTitle: 'Coast Almanac',
            date: '2026-01-02',
          }),
        }),
        expect.objectContaining({
          type: 'citationNode',
          attrs: expect.objectContaining({
            ref: 'Def567',
            sourceType: 'knowledge_base',
            sourceId: 'document-1',
            kbId: 'knowledge-1',
            blockId: 'block-1',
            title: '知识库原件',
            snippet: '块级原文',
          }),
        }),
      ])
    );

    // 验证行内代码中的 `[@iz8bq6]` 与链接原文字都原样保留，未被误水合或替换。
    expect(capturedDocNodes.filter(node => node.type === 'citationNode')).toHaveLength(2);
    expect(capturedCodeMarkedTexts).toEqual(['[@iz8bq6]']);
    expect(capturedLinks).toEqual([{ text: '打开手册', href: 'workspace:/潮位手册.md' }]);

    // 验证序列化回 Markdown 后与源内容一致，无界面角标/隐藏提示/公式拼接/改写链接文字。
    expect(serializedMarkdown).toContain('### 潮位记录');
    expect(serializedMarkdown).toContain('```js\nconst levels = [3, 5]\n```');
    expect(serializedMarkdown).toContain('$$\n\\frac{3+5}{2} = 4\n$$');
    expect(serializedMarkdown).toContain('$E=mc^2$');
    expect(serializedMarkdown).toContain('[打开手册](workspace:/潮位手册.md)');
    expect(serializedMarkdown).toContain('读数来源 [@iz8bq6] 与 [@Def567]');
    expect(serializedMarkdown).not.toContain('已复制');
    expect(serializedMarkdown).not.toContain('[潮位手册.md](workspace:/潮位手册.md)');
    expect(serializedMarkdown).not.toMatch(/^\s*JS\s*$/m);
  });

  it('缺少快照的引用标记保持原样文本并计入 missing 统计，不阻塞文档保存', async () => {
    const result = await exportAnswersAsDocument({
      sources: [{ content: '# 汇总\n\n已知 [@iz8bq6] 与未知 [@Zz9999]', turnId: 'turn-1' }],
      conversationId: 'conversation-1',
      findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
      conversationMessage: key => key,
    });

    expect(result).toMatchObject({
      success: true,
      hydrationStats: {
        total: 2,
        hydrated: 1,
        missing: [{ turnId: 'turn-1', ref: 'Zz9999' }],
      },
    });
    const saved = readSaved(result.documentId);
    const citationRefs: unknown[] = [];
    saved.descendants(node => {
      if (node.type.name === 'citationNode') citationRefs.push(node.attrs.ref);
    });
    expect(citationRefs).toEqual(['iz8bq6']);
    expect(saved.textContent).toContain('与未知 [@Zz9999]');
  });

  it('用回答里的第一个标题命名文档，任意级别都算；代码块注释和引用标记不进文件名', async () => {
    const names: string[] = [];
    registerWorkspaceDocumentExportPort({
      async saveMarkdownAsDocument(params) {
        names.push(params.name);
        return { success: true, documentId: 'saved' };
      },
    });
    const save = (content: string) => exportAnswersAsDocument({
      sources: [{ content, turnId: 'turn-1' }],
      conversationId: 'conversation-1',
      findCitationByRef: () => null,
      conversationMessage: (key, params) => `${key}|${params?.date}|${params?.time}`,
    });

    await save('```sh\n# 安装依赖\n```\n\n### **潮位** 记录 [@iz8bq6]\n\n正文');
    await save('只有正文，没有标题。');
    await save('## 1/2 季度：A\\B 对比');

    expect(names[0]).toBe('潮位 记录');
    expect(names[1]).toMatch(/^conversation\.turn\.saveAsDocument\.defaultTitle \d{4}-\d{2}-\d{2} \d{4}$/);
    // 分隔符按所有节点名共用的规则换成“-”，删掉会把“1/2 季度”变成别的意思。
    expect(names[2]).toBe('1-2 季度：A-B 对比');
  });

  it('打开途中用户点了别的文档：正文和引用已经在库里，算保存成功', async () => {
    let openedContent = '';
    openDocument.mockImplementation(async ({ documentId }) => {
      openedContent = readSaved(documentId).textContent;
      // 打开被后一次点击接管。
      return false;
    });
    const result = await exportAnswersAsDocument({
      sources: [{ content: '北岸水位 3 米 [@iz8bq6]', turnId: 'turn-1' }],
      conversationId: 'conversation-1',
      findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
      conversationMessage: key => key,
    });
    expect(result.success).toBe(true);
    expect(openedContent).toContain('北岸水位 3 米');
    expect(JSON.stringify(readSaved(result.documentId).toJSON())).toContain('合成海岸年鉴');
  });
});

describe('带图片的回答另存为文档', () => {
  const save = (content: string, conversationId = 'conversation-1') => exportAnswersAsDocument({
    sources: [{ content, turnId: 'turn-1' }],
    conversationId,
    findCitationByRef: (_turnId, ref) => citationSnapshots.find(item => item.ref === ref) ?? null,
    conversationMessage: key => key,
  });
  const drawImage = async (name: string, background: string) => {
    const target = path.join(conversationDirectory, 'generated-images', name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await sharp({ create: { width: 8, height: 6, channels: 3, background } }).png().toFile(target);
  };
  /** 每个块一行：图片写题注，文字写内容，链接写出地址。 */
  const outline = (documentId: string | undefined) => {
    const lines: string[] = [];
    readSaved(documentId).forEach(block => {
      const node = block.firstChild;
      if (!node) return;
      if (node.type.name === 'imageBlock') {
        lines.push(`图片:${node.attrs.caption}`);
        return;
      }
      let text = '';
      node.descendants(child => {
        const link = child.marks.find(mark => mark.type.name === 'link');
        if (child.isText) text += link ? `<${child.text}|${link.attrs.href}>` : child.text;
        if (child.type.name === 'tableCell' || child.type.name === 'tableHeader') text += '|';
      });
      lines.push(`${node.type.name}:${text}`);
    });
    return lines;
  };
  const savedImages = (documentId: string | undefined) => {
    if (!documentId) throw new Error('Expected a saved document');
    return collectMarkdownImages(createMarkdownDocumentStore(database.getDb()).getDocument(documentId));
  };
  const count = (table: string) => database.getDb()
    .prepare<[], { total: number }>(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total;

  it('生成的图片成为文档自己的图片：同一张用两次共用资产，对话删除、应用重开后仍读得到', async () => {
    await drawImage('chart.png', 'red');
    const result = await save('# 潮位图\n\n![走势](conversation:/generated-images/chart.png)\n\n说明 [@iz8bq6]\n\n![再看一次](conversation:/generated-images/chart.png)');

    expect(result).toMatchObject({ success: true, hydrationStats: { hydrated: 1 } });
    expect(result).not.toHaveProperty('omittedImageCount');
    const images = savedImages(result.documentId);
    expect(images.map(image => [image.caption, image.width, image.height])).toEqual([['走势', 8, 6], ['再看一次', 8, 6]]);
    expect(images[0].id).not.toBe(images[1].id);
    expect(images[0].assetId).toBe(images[1].assetId);
    expect(count('document_asset_links')).toBe(1);
    expect(JSON.stringify(readSaved(result.documentId).toJSON())).toContain('合成海岸年鉴');

    await fs.rm(conversationDirectory, { recursive: true });
    database.getDb().prepare('DELETE FROM conversations WHERE conversation_id = ?').run('conversation-1');
    database.close();
    database = new DatabaseService(path.join(root, 'workspace.sqlite'));
    database.initialize();
    const db = database.getDb();
    // 启动时的无主图片回收也不能带走它。
    await collectOrphanManagedImageAssets({ db, appDataRoot: root, storeId, logger: console, createdBeforeMs: Date.now() + 1 });
    const loader = createWorkspaceVerifiedImageLoader({
      db, storage: { appDataRoot: root, contentRoot: createManagedImageStoragePaths(root, storeId).contentRoot }, maxImagePixels: 10_000,
    });
    const assetId = savedImages(result.documentId)[0].assetId;
    if (!assetId) throw new Error('Expected a document asset');
    await expect(readDocumentImageAsset({ db, loader, assetId })).resolves.toMatchObject({ mediaType: 'image/png' });
  });

  it('夹在文字、标题、列表里的图片独立成块且编号延续，表格里的图片留下说明', async () => {
    await drawImage('a.png', 'red');
    await drawImage('b.png', 'blue');
    const result = await save([
      '## 一、结果 ![标题图](conversation:/generated-images/a.png)',
      '![图一](conversation:/generated-images/a.png)\n![图二](conversation:/generated-images/b.png)',
      '![图三](conversation:/generated-images/a.png)  \n*图 3 说明*',
      '1. 甲\n2. 乙 ![列表图](conversation:/generated-images/b.png) 后文\n3. 丙',
      '| 站点 | 图 |\n| --- | --- |\n| 北岸 | 见 ![表格图](conversation:/generated-images/a.png) |',
    ].join('\n\n'));

    expect(outline(result.documentId)).toEqual([
      'headingBlock:一、结果', '图片:标题图',
      '图片:图一', '图片:图二',
      '图片:图三', 'baseBlock:图 3 说明',
      'listItemBlock:甲', 'listItemBlock:乙', '图片:列表图', 'baseBlock:后文', 'listItemBlock:丙',
      'table:|站点|图|北岸|见 表格图',
    ]);
    const numbers: unknown[] = [];
    readSaved(result.documentId).descendants(node => {
      if (node.type.name === 'listItemBlock') numbers.push(node.attrs.start);
    });
    expect(numbers).toEqual([1, 2, 3]);
    expect(result.omittedImageCount).toBe(1);
  });

  it('网络图片留成可点开的链接，徽章保留外层链接；代码里的图片语法原样保留', async () => {
    const result = await save([
      '![海岸](https://example.com/coast.png)',
      '前 ![](https://example.com/plain.png) 后',
      '[![状态](https://example.com/badge.svg)](https://example.com/build)',
      '| 图 |\n| --- |\n| ![格内](https://example.com/cell.png) |',
      '写法是 `![题注](conversation:/a.png)`。',
      '```md\n![题注](https://example.com/a.png)\n```',
    ].join('\n\n'));

    expect(outline(result.documentId)).toEqual([
      'baseBlock:<海岸|https://example.com/coast.png>',
      'baseBlock:前 <https://example.com/plain.png|https://example.com/plain.png> 后',
      'baseBlock:<状态|https://example.com/build>',
      'table:|图|<格内|https://example.com/cell.png>',
      'baseBlock:写法是 ![题注](conversation:/a.png)。',
      'codeBlock:![题注](https://example.com/a.png)',
    ]);
    expect(result.omittedImageCount).toBe(4);
    expect(count('assets')).toBe(0);
  });

  it('好图坏图都有：能收的收下，文件不在、格式不支持、超过上限、越出目录的各留说明，正文完整', async () => {
    await drawImage('good.png', 'red');
    const file = (name: string) => path.join(conversationDirectory, name);
    await fs.writeFile(file('vector.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await fs.writeFile(file('broken.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
    await fs.writeFile(file('large.png'), Buffer.concat([
      await fs.readFile(file('generated-images/good.png')), Buffer.alloc(MAX_IMAGE_BYTES),
    ]));
    const result = await save([
      '开头',
      '![好图](conversation:/generated-images/good.png)',
      '![已删除](conversation:/generated-images/gone.png)',
      '![](conversation:/generated-images/gone.png)',
      '![矢量](conversation:/vector.svg)',
      '![损坏](conversation:/broken.png)',
      '![过大](conversation:/large.png)',
      '![越界](conversation:/..%2Fworkspace.sqlite)',
      '![别的文档](linnya-image://image-1)',
      '结尾',
    ].join('\n\n'));

    expect(outline(result.documentId)).toEqual([
      'baseBlock:开头', '图片:好图', 'baseBlock:已删除', 'baseBlock:gone.png', 'baseBlock:矢量',
      'baseBlock:损坏', 'baseBlock:过大', 'baseBlock:越界', 'baseBlock:别的文档', 'baseBlock:结尾',
    ]);
    expect(result.omittedImageCount).toBe(7);
    expect(count('document_asset_links')).toBe(1);
  });

  it('对话已经不存在时正文照存，不为它重新建目录', async () => {
    const result = await save('正文\n\n![图](conversation:/generated-images/a.png)', 'conversation-gone');
    expect(outline(result.documentId)).toEqual(['baseBlock:正文', 'baseBlock:图']);
    expect(result.omittedImageCount).toBe(1);
    const directories = await fs.readdir(path.dirname(conversationDirectory));
    expect(directories.filter(name => !name.startsWith('.'))).toEqual([path.basename(conversationDirectory)]);
  });

  it('没有图片的回答：结果不带图片张数', async () => {
    const result = await save('# 纯文字\n\n正文');
    expect(gateway.create).toHaveBeenCalledWith({
      projectId, name: '纯文字', parentId: null, type: 'document', markdown: '# 纯文字\n\n正文', citationHydration: {},
      answerConversationId: 'conversation-1',
    });
    expect(result).toEqual({
      success: true, documentId: expect.any(String), hydrationStats: { total: 0, hydrated: 0, missing: [] },
    });
  });

  it('登记归属时出错：整次失败，不留空文档和归属，已接管的图片由启动回收清掉', async () => {
    await drawImage('a.png', 'red');
    const db = database.getDb();
    db.exec(`CREATE TRIGGER reject_link BEFORE INSERT ON document_asset_links BEGIN SELECT RAISE(ABORT, 'disk failure'); END`);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await save('正文\n\n![图](conversation:/generated-images/a.png)');

    expect(result.success).toBe(false);
    expect(JSON.stringify(errors.mock.calls.map(call => String(call[1])))).toContain('disk failure');
    expect(count("workspace_nodes WHERE type = 'document'")).toBe(0);
    expect(count('document_versions')).toBe(0);
    expect(count('document_asset_links')).toBe(0);
    await collectOrphanManagedImageAssets({ db, appDataRoot: root, storeId, logger: console, createdBeforeMs: Date.now() + 1 });
    expect(count('assets')).toBe(0);
  });

  it('写错的图表和不能成为批注的注释按原文留成代码块，好图表和其余正文照常，不计入图片张数', async () => {
    await drawImage('a.png', 'red');
    const good = JSON.stringify({ chartType: 'bar', title: '潮位', categories: ['北岸'], series: [{ name: '水位', values: [3] }] });
    const result = await save([
      '开头',
      '```linnya-chart\n{"chartType": "bar",\n```',
      `\`\`\`linnya-chart\n${good}\n\`\`\``,
      '- 列表\n\n  ```linnya-chart\n  {"chartType": "nope"}\n  ```',
      '<!-- -->',
      '<!-- linnya-annotation:v9\n{}\n-->',
      '![图](conversation:/generated-images/a.png)',
      '结尾 <!-- 行内 -->',
      '<!-- 没写完\n最后一行',
    ].join('\n\n'));

    expect(result.success).toBe(true);
    expect(result).not.toHaveProperty('omittedImageCount');
    expect(outline(result.documentId)).toEqual([
      'baseBlock:开头', 'codeBlock:{"chartType": "bar",', 'chartBlock:',
      'listItemBlock:列表', 'codeBlock:{"chartType": "nope"}',
      'codeBlock:<!-- -->', 'codeBlock:<!-- linnya-annotation:v9\n{}\n-->',
      '图片:图', 'baseBlock:结尾 <!-- 行内 -->', 'codeBlock:<!-- 没写完\n最后一行',
    ]);
  });

  it('没有对话编号的建文档入口仍按严格规则：写错的图表整次失败，不留文档', async () => {
    const markdown = '```linnya-chart\n{\n```';
    await expect(gateway.create({ projectId, name: '严格', type: 'document', markdown })).rejects.toThrow('Invalid linnya-chart fence');
    expect(count("workspace_nodes WHERE type = 'document'")).toBe(0);
  });
});
