import { hideNotice, showNotice } from '../../shared/testkit/workspaceNotifications';
import { expect, it, vi } from 'vitest';
import { editTableView, saveViewSettings } from '../rowWindowTransport';
import { useViewActions } from './useViewActions';
import { useViewSettings } from './useViewSettings';

vi.mock('../rowWindowTransport', () => ({ editTableView: vi.fn(), saveViewSettings: vi.fn() }));

it('查找词保存成功只撤回当前视图的查找失败，未提交的筛选条件仍可重试', async () => {
  const settings = useViewSettings(async () => {});
  const filter = { kind: 'all', terms: [] } as const;
  vi.mocked(saveViewSettings).mockRejectedValue(new Error('保存失败'));
  settings.save('table', 'grid', 1, { filter });
  settings.save('table', 'grid', 1, { findText: '提纲' });
  settings.save('table', 'board', 1, { findText: '提纲' });
  await vi.waitFor(() => expect(showNotice).toHaveBeenCalledTimes(3));
  const [filterKey, searchKey, boardKey] = showNotice.mock.calls.map(([, , options]) => options?.recoveryKey);
  expect(new Set([filterKey, searchKey, boardKey]).size).toBe(3);
  expect(searchKey).toBeTruthy();
  expect(filterKey).toBeTruthy();
  vi.mocked(saveViewSettings).mockResolvedValue({ ok: true, result: { viewId: 'grid', revision: 2 } });
  settings.save('table', 'grid', 1, { findText: '采访提纲' });
  await vi.waitFor(() => expect(hideNotice.mock.calls).toEqual([[searchKey]]));
  expect(settings.filterDraft.value?.filter).toEqual(filter);
  settings.save('table', 'grid', 2, { filter });
  await vi.waitFor(() => expect(hideNotice.mock.calls).toEqual([[searchKey], [filterKey]]));
  expect(settings.filterDraft.value).toBeNull();
});

it('视图改名从发起时的表取键，相同视图 ID 的另一张表保存成功不会清掉旧错误', async () => {
  let containerId = 'table-a';
  const views = useViewActions(() => ({ containerId, revision: 1, columns: [] }), vi.fn());
  vi.mocked(editTableView).mockRejectedValueOnce(new Error('保存失败')).mockResolvedValue(2);
  const rename = views.rename('grid', '计划');
  containerId = 'table-b';
  await rename;
  const key = showNotice.mock.lastCall?.[2]?.recoveryKey;
  expect(key).toBeTruthy();
  await views.rename('grid', '进度');
  expect(hideNotice).not.toHaveBeenCalledWith(key);
  containerId = 'table-a';
  await views.rename('grid', '计划');
  expect(hideNotice).toHaveBeenCalledWith(key);
});
