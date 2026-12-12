// @vitest-environment jsdom
import { effectScope } from 'vue';
import { expect, it, vi } from 'vitest';
import * as ipc from '@plugin/renderer/pluginIpcClient';
import * as push from '@plugin/renderer/pluginPushClient';
import { useCsvTransfer } from '../base/src/renderer/features/csv/useCsvTransfer';
import { csvMapping } from '../base/src/renderer/features/csv/csvPresentation';
it('sends selected new CSV columns through a cloneable Desktop request and detaches progress on completion', async () => {
  const off = vi.fn(),
    watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(off);
  const calls: unknown[] = [];
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      calls.push(structuredClone(payload));
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'status') {
        return {
          success: true,
          data: { state: 'finished', result: { ok: true, committed: 1, total: 1, skipped: [] } },
        };
      }
      return { success: true, data: null };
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
      columns: [{ name: '编号', action: 'createOrSkip', fieldId: null, type: 'text', plainPercentCells: 0 }],
    };
    form.choices.value = { 编号: 'create:text' };
    await form.run();
    expect(calls).toMatchObject([
      { op: 'import', createTypes: { 编号: 'text' } },
      { op: 'status' },
      { op: 'release' },
    ]);
    expect(form.error.value).toBe('');
    expect(form.committed.value).toBe(1);
    expect(off).toHaveBeenCalledOnce();
  } finally {
    scope.stop();
    host.mockRestore();
    watch.mockRestore();
  }
});

it('holds the import until plain numbers in a percent column have a reading, and sends the reading only while that column still maps to a percent field', async () => {
  const watch = vi.spyOn(push, 'onRendererPluginPush').mockReturnValue(vi.fn());
  const calls: unknown[] = [];
  const host = vi
    .spyOn(ipc, 'invokeRendererPluginIpc')
    .mockImplementation(async (_plugin, _channel, payload) => {
      calls.push(structuredClone(payload));
      if (typeof payload === 'object' && payload && 'op' in payload && payload.op === 'status') {
        return {
          success: true,
          data: { state: 'finished', result: { ok: true, committed: 2, total: 2, skipped: [] } },
        };
      }
      return { success: true, data: null };
    });
  const scope = effectScope();
  try {
    const form = scope.run(() => useCsvTransfer({ containerId: 'quotes' }, key => key));
    if (!form) throw new Error('页面未打开');
    form.start('import');
    const preview = {
      targets: [
        { fieldId: 'share', label: '占比', type: 'percent' as const },
        { fieldId: 'note', label: '备注', type: 'text' as const },
      ],
      revision: 3,
      count: 2,
      sample: [['25'], ['12.5%']],
      issues: [],
      invalidCells: 0,
      columns: [
        { name: '占比', action: 'match' as const, fieldId: 'share', type: 'percent' as const, plainPercentCells: 1 },
      ],
    };
    form.initial.value = preview;
    form.preview.value = preview;
    expect(form.percentPending.value).toBe(true);
    form.setPercentReading('占比', 'tenths');
    expect(form.percentPending.value).toBe(true);
    form.setPercentReading('占比', 'percent');
    expect(form.percentPending.value).toBe(false);

    // 改映到文字列后读法不再发出（后端会拒绝指到非百分比列的读法），改回来又带上。
    expect(csvMapping({ 占比: 'field:note' }, { 占比: 'percent' }, preview)).not.toHaveProperty(
      'percentPlain'
    );
    expect(csvMapping({}, { 占比: 'percent' }, preview)).toMatchObject({
      percentPlain: { 占比: 'percent' },
    });
    await form.run();
    expect(calls[0]).toMatchObject({ op: 'import', percentPlain: { 占比: 'percent' } });
  } finally {
    scope.stop();
    host.mockRestore();
    watch.mockRestore();
  }
});
