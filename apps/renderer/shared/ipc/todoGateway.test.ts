// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function record(fields: Record<string, unknown> = {}) {
  return {
    id: 'todo-1',
    project_id: 'project-1',
    title: '写验收记录',
    description: null,
    status: 'todo',
    priority: null,
    custom_tags_json: null,
    due_date: null,
    due_time: null,
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    ...fields,
  };
}

describe('Todo 网关校验主进程回执', () => {
  it('记录形状正确时按原样交付给界面', async () => {
    const getForProject = vi.fn(async () => ({ success: true, data: [record()] }));
    vi.stubGlobal('electronAPI', { 'todo:get-for-project': getForProject });
    const { todoGateway } = await import('./todoGateway');

    await expect(todoGateway['get-for-project']('project-1'))
      .resolves.toStrictEqual({ success: true, data: [record()] });
    expect(getForProject).toHaveBeenCalledExactlyOnceWith('project-1');
  });

  it('记录形状不对时报错，不能当作成功结果交给界面', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // status 超出后端既定取值：旧实现会原样当成功，界面随后静默传下未知状态。
    const getForProject = vi.fn(async () => ({ success: true, data: [record({ status: 'archived' })] }));
    vi.stubGlobal('electronAPI', { 'todo:get-for-project': getForProject });
    const { todoGateway } = await import('./todoGateway');

    const result = await todoGateway['get-for-project']('project-1');

    expect(result.success).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
  });

  it('删除回执的 changes 不是数字时报错，后端失败回执保留错误文本', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const remove = vi.fn()
      .mockResolvedValueOnce({ success: true, data: { changes: '1' } })
      .mockResolvedValueOnce({ success: false, error: 'todo not found' });
    vi.stubGlobal('electronAPI', { 'todo:delete': remove });
    const { todoGateway } = await import('./todoGateway');

    await expect(todoGateway.delete('todo-1')).resolves.toMatchObject({ success: false });
    await expect(todoGateway.delete('todo-1')).resolves.toStrictEqual({ success: false, error: 'todo not found' });
    expect(logged).toHaveBeenCalledOnce();
  });
});
