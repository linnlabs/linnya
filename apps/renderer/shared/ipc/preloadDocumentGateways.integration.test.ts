// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlockHistoryGateway } from './blockHistoryGateway';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('文档操作通过已发布的 preload 方法', () => {
  it('保存和打开通知没有 data，按原样回执；拒绝响应仍有面向用户的消息', async () => {
    const open = vi.fn(async () => ({ success: true }));
    const save = vi.fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({
        success: false,
        error: 'version conflict',
        userMessage: { key: 'workspace.document.versionConflict', params: { documentId: 'doc' } },
      });
    vi.stubGlobal('electronAPI', { 'workspace:save-document': save, 'workspace:notify-document-opened': open });
    const { workspaceGateway } = await import('./workspaceGateway');
    const edit = { documentId: 'doc', content: { type: 'doc', content: [] } };

    await expect(workspaceGateway['notify-document-opened']({ documentId: 'doc' }))
      .resolves.toStrictEqual({ success: true });
    await expect(workspaceGateway['save-document'](edit)).resolves.toStrictEqual({ success: true });
    await expect(workspaceGateway['save-document'](edit)).resolves.toEqual({
      success: false, error: 'version conflict',
      userMessage: { key: 'workspace.document.versionConflict', params: { documentId: 'doc' } },
    });
    expect(open).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc' });
    expect(save).toHaveBeenNthCalledWith(1, edit);
  });

  it('最新版本缺席与删除成功保留不同回执，损坏的版本正文结构不能冒充正常结果', async () => {
    const getLatest = vi.fn().mockResolvedValueOnce({ success: true, data: null })
      .mockResolvedValueOnce({ success: true, data: { id: 'wrong-shape' } });
    const deleteVersion = vi.fn(async () => ({ success: true, data: undefined }));
    vi.stubGlobal('electronAPI', {
      'block-history:get-latest-version': getLatest,
      'block-history:delete-version': deleteVersion,
    });
    const blockHistoryGateway = createBlockHistoryGateway();
    const selection = { documentNodeId: 'doc', targetBlockId: 'block' };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(blockHistoryGateway.getLatestVersion(selection)).resolves.toStrictEqual({ success: true, data: null });
    await expect(blockHistoryGateway.deleteVersion({ versionId: 'version' })).resolves.toStrictEqual({ success: true, data: undefined });
    await expect(blockHistoryGateway.getLatestVersion(selection)).resolves.toMatchObject({ success: false });
    expect(logged).toHaveBeenCalledOnce();
  });
});
