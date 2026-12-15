import assert from 'node:assert/strict';
import { createSemanticRecordTestRuntime } from '../semanticRecordTestRuntime';
import { defineSemanticFieldContract } from './semanticFieldContract';

defineSemanticFieldContract('字段管理 · 内存', () => {
  const containerId = 'samples';
  const port = createSemanticRecordTestRuntime({ projectId: 'project',
    documents: [{ id: containerId, revision: 1, inTrash: false, container: true }],
    assetIds: ['scan'],
    tags: [{ id: 'stock', containerIds: [containerId] }, { id: 'other', containerIds: [] }],
  });
  function read(id: string) {
    const row = port.read(id);
    assert(row);
    return row;
  }
  return { assetId: 'scan', fields: port.fields('stock'), otherTag: port.fields('other'), otherTagId: 'other', read,
    add(values) {
      const result = port.write({ kind: 'create', expectedRevision: 0, positionKey: 'a0', containerId,
        cells: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { value }])) });
      assert.equal(result.kind, 'written');
      return result.receipt.id;
    },
    set(id, values) {
      const result = port.write({ kind: 'set', id, expectedRevision: read(id).revision,
        cells: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }])) });
      assert.equal(result.kind, 'written');
    },
  };
});
