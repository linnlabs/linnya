// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { readDocument } = vi.hoisted(() => {
  // 生产 extension registry 里的 IPC gateway 在加载时要求 preload API 存在。
  Object.assign(window, { electronAPI: {} });
  return { readDocument: vi.fn() };
});
vi.mock('../../../../../shared/ipc/workspaceGateway', () => ({
  workspaceGateway: { 'read-document': readDocument },
}));
// Editor 的 Markdown 解析服务与导出无关；生产 extension registry 构造时会引用它。
vi.mock('../../../../../shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(),
  parseMarkdownToBlocksByStreaming: vi.fn(),
}));

import { interpolateMessage } from '@app/localization';
import type { WorkspaceMessageResolver } from '../../../definitions/workspaceMessages';
import { WORKSPACE_MESSAGE_CATALOG } from '../../../definitions/workspaceMessageCatalog';
import type { WorkspaceNode } from '../../../definitions/workspaceTree';
import { describeBatchExportResult } from '../../../functions/describeBatchExportResult';
import { batchExportProjectAsMarkdown, type BatchExportResult } from './batchExportService';

function node(id: string, name: string, type: string, children?: WorkspaceNode[] | null): WorkspaceNode {
  return {
    id, name, type, projectId: 'project', parentId: null, isExpanded: false, depth: 0,
    ...(children !== undefined ? { children } : {}),
  };
}

function paragraphDocument(text: string): unknown {
  return {
    type: 'doc',
    content: [{
      type: 'rootBlock',
      attrs: { id: `root-${text}` },
      content: [{ type: 'baseBlock', attrs: { id: `base-${text}` }, content: [{ type: 'text', text }] }],
    }],
  };
}

const exportFiles = vi.fn();
const openDirectoryDialog = vi.fn();
const workspaceMessage = (key: string, params?: Record<string, unknown>) => {
  if (key === 'workspace.sidebar.fileTree.batchExportNameSeparator') return '、';
  return params ? `${key} ${JSON.stringify(params)}` : key;
};

function createLocaleMessageResolver(locale: 'zh-CN' | 'en-US'): WorkspaceMessageResolver {
  return (key, params) => {
    const template = WORKSPACE_MESSAGE_CATALOG.catalogs[locale]?.[key];
    if (!template) throw new Error(`Missing workspace message (${locale}): ${key}`);
    return interpolateMessage(template, params);
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  readDocument.mockReset();
  exportFiles.mockReset();
  openDirectoryDialog.mockReset();
  openDirectoryDialog.mockResolvedValue({ success: true, data: { canceled: false, filePaths: ['/export'] } });
  exportFiles.mockImplementation(async ({ files }: { files: Array<{ fileName: string }> }) => ({
    success: true,
    data: { writtenPaths: files.map(file => `/export/${file.fileName}`) },
  }));
  vi.stubGlobal('electronAPI', {
    openDirectoryDialog,
    exportFilesToDirectory: exportFiles,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('批量导出逐篇处理', () => {
  // 首次导出会加载正式编辑器 schema，CI 上也要覆盖这条冷路径。
  it('坏文档列为失败、其余全部写出；没有打开任何文档也能导出；插件文档只计数', async () => {
    const tree = [
      node('normal', '正常', 'document'),
      node('unreadable', '正文损坏', 'document'),
      node('folder', '资料', 'folder', [
        node('invalid', '结构不合法', 'document'),
        node('nested', '子文档', 'document'),
      ]),
      node('missing-image', '缺图', 'document'),
      node('slides', '演示', 'slides'),
    ];
    readDocument.mockImplementation(async ({ documentId }: { documentId: string }) => {
      if (documentId === 'unreadable') {
        return { success: false, error: '这篇文档的正文已损坏，无法读取（Unexpected end of JSON input）' };
      }
      if (documentId === 'invalid') {
        // 后端放行了也要在这里拦住：结构不合法的文档不能写出半篇。
        return { success: true, data: { content: { type: 'doc', content: [{ type: 'paragraph' }] }, pendingRevisions: [] } };
      }
      if (documentId === 'missing-image') {
        return {
          success: true,
          data: {
            content: {
              type: 'doc',
              content: [{
                type: 'rootBlock',
                attrs: { id: 'root-image' },
                content: [{ type: 'imageBlock', attrs: { id: 'image', src: 'media://load/doc-image/missing.png' } }],
              }],
            },
            pendingRevisions: [],
          },
        };
      }
      return { success: true, data: { content: paragraphDocument(`${documentId} 正文`), pendingRevisions: [] } };
    });

    const result = await batchExportProjectAsMarkdown({
      treeStore: { projectTree: tree, findNodeById: () => null, loadNodeChildren: async () => undefined },
      settings: {},
      workspaceMessage,
    });

    expect(result).toEqual({
      success: true,
      exportedCount: 3,
      failedDocumentNames: ['正文损坏', '结构不合法'],
      failedFolderNames: [],
      skippedPluginDocumentCount: 1,
    });
    expect(exportFiles).toHaveBeenCalledOnce();
    const files: Array<{ fileName: string; content: string }> = exportFiles.mock.calls[0][0].files;
    expect(files.map(file => file.fileName)).toEqual(['正常.md', '子文档.md', '缺图.md']);
    expect(files[0]?.content).toContain('normal 正文');
    // 缺图不影响导出：图片按现有规则写成块引用。
    expect(files[2]?.content).toContain('linnya-image://image');
  }, 30_000);

  it('全部失败时不写任何文件，如实报告 0 篇', async () => {
    readDocument.mockResolvedValue({ success: false, error: 'broken' });
    const result = await batchExportProjectAsMarkdown({
      treeStore: { projectTree: [node('a', 'A', 'document')], findNodeById: () => null, loadNodeChildren: async () => undefined },
      settings: {},
      workspaceMessage,
    });
    expect(result).toEqual({
      success: true, exportedCount: 0, failedDocumentNames: ['A'], failedFolderNames: [], skippedPluginDocumentCount: 0,
    });
    expect(exportFiles).not.toHaveBeenCalled();
  });

  it('部分成功：未展开目录加载失败记录失败目录，真实空目录不报错，其余文档照常导出', async () => {
    const failedFolder = node('failed-folder', '损坏目录', 'folder', null);
    const unloadedEmptyFolder = node('empty-unloaded', '未展开空目录', 'folder', null);
    const loadedEmptyFolder = node('empty-loaded', '已加载空目录', 'folder', []);
    const nestedFailedFolder = node('nested-failed', '深层失败目录', 'folder', null);
    const loadableFolder = node('loadable-folder', '待展开目录', 'folder', null);
    const tree = [
      node('normal', '正常', 'document'),
      node('bad-doc', '损坏文档', 'document'),
      failedFolder,
      unloadedEmptyFolder,
      loadedEmptyFolder,
      loadableFolder,
      node('slides', '演示', 'slides'),
    ];
    const loadNodeChildren = vi.fn(async (target: WorkspaceNode) => {
      if (target.id === 'empty-unloaded') {
        target.children = [];
      } else if (target.id === 'loadable-folder') {
        target.children = [
          node('nested-doc', '子文档', 'document'),
          nestedFailedFolder,
        ];
      }
      // failed-folder 与 nested-failed 模拟加载失败：children 保持 null。
    });
    readDocument.mockImplementation(async ({ documentId }: { documentId: string }) => {
      if (documentId === 'bad-doc') return { success: false, error: 'read failed' };
      return { success: true, data: { content: paragraphDocument(`${documentId} 正文`), pendingRevisions: [] } };
    });

    const result = await batchExportProjectAsMarkdown({
      treeStore: { projectTree: tree, findNodeById: () => null, loadNodeChildren },
      settings: {},
      workspaceMessage,
    });

    expect(result).toEqual({
      success: true,
      exportedCount: 2,
      failedDocumentNames: ['损坏文档'],
      failedFolderNames: ['损坏目录', '深层失败目录'],
      skippedPluginDocumentCount: 1,
    });
    expect(openDirectoryDialog).toHaveBeenCalledOnce();
    expect(exportFiles).toHaveBeenCalledOnce();
    const files: Array<{ fileName: string; content: string }> = exportFiles.mock.calls[0][0].files;
    expect(files.map(file => file.fileName)).toEqual(['正常.md', '子文档.md']);
    expect(loadNodeChildren.mock.calls.map(([target]) => target.id)).toEqual([
      'failed-folder',
      'empty-unloaded',
      'loadable-folder',
      'nested-failed',
    ]);
  }, 30_000);

  it('全目录失败且文档数为 0：不打开保存对话框、不报无文档，如实报告失败目录和插件文档份数', async () => {
    const tree = [
      node('fail-1', '目录甲', 'folder', null),
      node('fail-2', '目录乙', 'folder', null),
      node('empty', '空目录', 'folder', []),
      node('slides', '演示', 'slides'),
    ];
    const loadNodeChildren = vi.fn(async () => undefined);

    const result = await batchExportProjectAsMarkdown({
      treeStore: { projectTree: tree, findNodeById: () => null, loadNodeChildren },
      settings: {},
      workspaceMessage,
    });

    expect(result).toEqual({
      success: true,
      exportedCount: 0,
      failedDocumentNames: [],
      failedFolderNames: ['目录甲', '目录乙'],
      skippedPluginDocumentCount: 1,
    });
    expect(openDirectoryDialog).not.toHaveBeenCalled();
    expect(exportFiles).not.toHaveBeenCalled();
    expect(readDocument).not.toHaveBeenCalled();
  });

  it('未展开目录真实为空且无文档时：不报目录失败，仍返回无文档错误', async () => {
    const emptyFolder = node('empty-unloaded', '真实空目录', 'folder', null);
    const loadNodeChildren = vi.fn(async (target: WorkspaceNode) => {
      target.children = [];
    });

    const result = await batchExportProjectAsMarkdown({
      treeStore: { projectTree: [emptyFolder], findNodeById: () => null, loadNodeChildren },
      settings: {},
      workspaceMessage,
    });

    expect(result).toEqual({
      success: false,
      error: { key: 'workspace.export.batch.noDocuments' },
    });
    expect(openDirectoryDialog).not.toHaveBeenCalled();
    expect(exportFiles).not.toHaveBeenCalled();
  });
});

describe('批量导出结果提示', () => {
  const success = (overrides: Partial<Extract<BatchExportResult, { success: true }>>) => ({
    success: true as const, exportedCount: 3, failedDocumentNames: [], failedFolderNames: [], skippedPluginDocumentCount: 0, ...overrides,
  });

  it('全部成功：成功提示；有插件文档时说明不在范围内', () => {
    expect(describeBatchExportResult(success({}), workspaceMessage)).toEqual({
      message: 'workspace.sidebar.fileTree.batchExportComplete {"count":3}',
      type: 'success',
    });
    expect(describeBatchExportResult(success({ skippedPluginDocumentCount: 2 }), workspaceMessage).message)
      .toBe('workspace.sidebar.fileTree.batchExportComplete {"count":3} workspace.sidebar.fileTree.batchExportPluginDocumentsSkipped {"count":2}');
  });

  it('部分失败：列出失败文档名，超过 5 篇用省略号', () => {
    const notice = describeBatchExportResult(
      success({ failedDocumentNames: ['一', '二', '三', '四', '五', '六'] }),
      workspaceMessage,
    );
    expect(notice.type).toBe('warning');
    expect(notice.message).toBe(
      'workspace.sidebar.fileTree.batchExportPartial {"count":3,"failedCount":6,"names":"一、二、三、四、五…"}',
    );
  });

  it('文档和文件夹同时失败：分别按 5 项上限截断并合并提示', () => {
    const notice = describeBatchExportResult(
      success({
        exportedCount: 2,
        failedDocumentNames: ['文1', '文2', '文3', '文4', '文5', '文6'],
        failedFolderNames: ['目1', '目2', '目3', '目4', '目5', '目6'],
        skippedPluginDocumentCount: 1,
      }),
      workspaceMessage,
    );
    expect(notice.type).toBe('warning');
    expect(notice.message).toBe(
      'workspace.sidebar.fileTree.batchExportPartial {"count":2,"failedCount":6,"names":"文1、文2、文3、文4、文5…"}'
      + ' workspace.sidebar.fileTree.batchExportFoldersFailed {"failedCount":6,"names":"目1、目2、目3、目4、目5…"}'
      + ' workspace.sidebar.fileTree.batchExportPluginDocumentsSkipped {"count":1}',
    );
  });

  it('只读到部分目录时提示数量和缺项，全部失败时不报完成', () => {
    const zh = createLocaleMessageResolver('zh-CN');
    const en = createLocaleMessageResolver('en-US');
    const partial = success({ exportedCount: 1, failedFolderNames: ['资料', '归档'] });
    expect(describeBatchExportResult(partial, zh)).toEqual({
      type: 'warning', message: '已导出 1 篇，2 个文件夹读取失败：资料、归档。',
    });
    expect(describeBatchExportResult(partial, en).message).toContain('Unreadable folders (2): 资料, 归档');
    const failed = success({ exportedCount: 0, failedFolderNames: ['Docs'], skippedPluginDocumentCount: 1 });
    expect(describeBatchExportResult(failed, zh)).toEqual({
      type: 'warning', message: '1 个文件夹读取失败：Docs。 另有 1 份插件文档不在 Markdown 导出范围内。',
    });
    expect(describeBatchExportResult(failed, en)).toEqual({
      type: 'warning', message: 'Unreadable folders (1): Docs. Plugin documents excluded from Markdown export (1).',
    });
  });
});
