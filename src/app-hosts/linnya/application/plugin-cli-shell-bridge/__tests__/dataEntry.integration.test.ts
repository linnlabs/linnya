import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { afterEach, expect, it, vi } from 'vitest';
import { currentActionActor } from 'src/domains/action-ledger';
import { activateDesiredBackendPluginClis, clearBackendPluginClisForTests } from '../../../plugin-registry/pluginCliInvocationRuntime';
import { runPluginRecordRead } from '../../semantic-records/orchestration/pluginRecordActor';
import { createDataEntryReceiver, type RecordDelivery } from '..';

afterEach(clearBackendPluginClisForTests);

it('only admits structured batches for the active receiver and binds the writer and project in the host', async () => {
  const prepare = vi.fn();
  const receiveBatch = vi.fn<NonNullable<BackendPluginCliContribution['receiveBatch']>>((_, context) => {
    expect(context.projectId).toBe('project');
    expect(runPluginRecordRead(currentActionActor)).toEqual({ kind: 'automation' });
    return { status: 'unconfirmed' };
  });
  const registration = { pluginId: 'inventory', cli: { prepare, receiveBatch } };
  const record = vi.fn<RecordDelivery>((_, _request, action) => action());
  const reportFailure = vi.fn();
  const submit = createDataEntryReceiver({
    resolveCli: id => id === registration.pluginId ? registration : undefined, internalDataContext: {},
  }, record, reportFailure);
  const scope = { projectId: 'project', signal: new AbortController().signal };
  const body = { pluginId: 'inventory', targetId: 'items', ruleId: 'stock', batchId: 'today' };
  const batch = { ...body, action: 'commit', rows: [{ sku: 'a', count: 0 }] };
  expect(submit(batch, scope)).toMatchObject({ code: 'receiver_unavailable' });
  record.mockClear();
  activateDesiredBackendPluginClis([registration]);
  for (const invalid of [{ ...batch, projectId: 'other' }, { ...batch, actor: 'user' },
    { ...batch, action: 'receipt' }, { ...batch, rows: [1] }, { ...body, action: 'commit' }]) {
    expect(submit(invalid, scope)).toMatchObject({ code: 'invalid_request' });
  }
  expect(record).not.toHaveBeenCalled();
  expect(receiveBatch).not.toHaveBeenCalled();
  expect(submit(batch, scope)).toEqual({ status: 'unconfirmed' });
  expect(record).toHaveBeenCalledExactlyOnceWith(undefined, batch, expect.any(Function));
  record.mockClear();
  const scheduled = { ...scope, scheduled: { runId: 'run', taskId: 'task' } };
  submit({ ...batch, action: 'preview' }, scheduled);
  submit({ ...body, action: 'receipt' }, scheduled);
  expect(record).not.toHaveBeenCalled();
  submit(batch, scheduled);
  expect(record).toHaveBeenCalledExactlyOnceWith('run', batch, expect.any(Function));
  expect(receiveBatch).toHaveBeenLastCalledWith(batch, expect.objectContaining({ scheduled: scheduled.scheduled }));
  expect(prepare).not.toHaveBeenCalled();
  receiveBatch.mockImplementationOnce(() => { throw new Error('internal'); });
  expect(submit(batch, scheduled)).toEqual({ status: 'unconfirmed' });
  expect(reportFailure).toHaveBeenCalledExactlyOnceWith(expect.any(Error), batch, scheduled);
  await clearBackendPluginClisForTests();
  expect(submit(batch, scope)).toMatchObject({ code: 'receiver_unavailable' });
});
