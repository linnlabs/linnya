// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { scheduledTasksClient } from '../scheduledTasksClient';

describe('scheduledTasksClient.controlCommand', () => {
  const originalElectronApi = window.electronAPI;

  afterEach(() => {
    Object.defineProperty(window, 'electronAPI', {
      value: originalElectronApi,
      configurable: true,
      writable: true,
    });
  });

  it('经 preload 调用 controlCommand 并按布尔合同解析结果', async () => {
    const controlCommand = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce('invalid');
    Object.defineProperty(window, 'electronAPI', {
      value: { scheduledTasks: { controlCommand } },
      configurable: true,
      writable: true,
    });

    const request = { task_id: 'cmd-1', run_id: 'run-1', action: 'allow_once' as const };
    expect(await scheduledTasksClient.controlCommand(request)).toBe(true);
    expect(controlCommand).toHaveBeenCalledWith(request);
    expect(await scheduledTasksClient.controlCommand({ ...request, action: 'stop' })).toBe(false);
    await expect(scheduledTasksClient.controlCommand({ ...request, action: 'reject' })).rejects.toThrow();
  });
});
