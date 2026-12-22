import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceOperationError } from '../../../definitions/workspaceOperationError';

const mocks = vi.hoisted(() => ({ pluginEnabled: true }));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({
  getWorkspaceNavigationPort: () => ({ openDocument: vi.fn() }),
}));
vi.mock('@/app/plugins/registry', () => ({
  getDocumentTypeByCreateRequestType: (type: string) =>
    ({ pluginId: 'platform', nodeType: type, label: '文档', defaultName: '未命名文档' }),
  resolveDocumentTypeByNodeType: vi.fn(),
}));
vi.mock('@/app/plugins/documentTypeUnavailableDiagnostics', () => ({
  logUnavailableDocumentTypeDiagnostics: vi.fn(),
}));
vi.mock('@/app/plugins/functions/pluginContributionPresentation', () => ({
  resolveDocumentTypeTextPresentation: (type: { label: string; defaultName: string }) => type,
}));
vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({ isPluginEnabled: () => mocks.pluginEnabled }),
}));

import { useDocumentOperations } from './useDocumentOperations';

const createDocument = vi.fn();
const createFolder = vi.fn();
const show = vi.fn();
const operations = () => useDocumentOperations(
  { flatProjectTree: [], findNodeById: () => null, createDocument, createFolder },
  { show, errorRevision: 0 },
);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.pluginEnabled = true;
  setActivePinia(createPinia());
});

it('目标文件夹已被删除时，新建文件和文件夹都写明原因', async () => {
  const failure = new WorkspaceOperationError({
    error: 'Parent node not found: folder',
    userMessage: { key: 'workspace.sidebar.node.parentNotFound' },
  });
  createDocument.mockRejectedValueOnce(failure);
  createFolder.mockRejectedValueOnce(failure);
  await operations().createNewFile({ parentId: 'folder' });
  await operations().createNewFolder({ parentId: 'folder' });
  expect(show.mock.calls).toEqual([
    ['目标文件夹不存在或已被删除', 'error'],
    ['目标文件夹不存在或已被删除', 'error'],
  ]);
});

it('插件停用时说明是插件停用，不发创建请求', async () => {
  mocks.pluginEnabled = false;
  await operations().createNewFile({ parentId: null });
  expect(show).toHaveBeenCalledWith('“文档”插件已停用', 'error');
  expect(createDocument).not.toHaveBeenCalled();
});
