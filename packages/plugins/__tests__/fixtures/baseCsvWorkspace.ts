import assert from 'node:assert/strict';
import { baseWorkspace } from './baseProject';
import { createBaseRows } from '../../base/src/backend/features/rowWindow/runtime';
import { changeColumn } from '../../base/src/backend/features/columnManagement/manageColumns';
import type { BaseColumnMutation } from '../../base/src/shared/definitions/columnOperations';

export async function csvWorkspace() {
  const p = await baseWorkspace(),
    runtime = createBaseRows()(p.db, p.projectId);
  const add = (
    containerId: string,
    spec: Pick<
      Extract<BaseColumnMutation, { kind: 'create' }>,
      'name' | 'type' | 'options' | 'targetTableId'
    >
  ) => {
    const result = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId,
      viewId: null,
      ...spec,
      expectedLayoutRevision: runtime.layoutFor(containerId).revision,
    });
    assert(result.ok, JSON.stringify(result));
    return result.result.columnId;
  };
  return { ...p, runtime, add };
}
