// @vitest-environment jsdom
import { effectScope } from 'vue';
import { expect, it, vi } from 'vitest';
import * as ipc from '@plugin/renderer/pluginIpcClient';
import * as push from '@plugin/renderer/pluginPushClient';
import { useCsvTransfer } from '../base/src/renderer/features/csv/useCsvTransfer';
it('sends selected new CSV columns through a cloneable Desktop request and detaches progress on completion', async () => {
  const off = vi.fn(),
    watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(off);
  const calls: unknown[] = [];
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      calls.push(structuredClone(payload));
      return { success: true, data: { ok: true, committed: 1, total: 1, skipped: [] } };
    });
  const scope = effectScope();
  try {
    const form = scope.run(() => useCsvTransfer({ containerId: 'quotes' }, key => key));
    if (!form) throw new Error('页面未打开');
    form.start('import');
    form.preview.value = {
      targets: [],
      revision: 0,
      count: 1,
      sample: [['00042']],
      issues: [],
      invalidCells: 0,
      columns: [{ name: '编号', action: 'createOrSkip', fieldId: null, type: 'text' }],
    };
    form.choices.value = { 编号: 'create:text' };
    await form.run();
    expect(calls).toMatchObject([{ op: 'import', createTypes: { 编号: 'text' } }]);
    expect(form.error.value).toBe('');
    expect(off).toHaveBeenCalledOnce();
  } finally {
    scope.stop();
    host.mockRestore();
    watch.mockRestore();
  }
});
