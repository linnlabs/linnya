import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import type { listProjectAgents } from '../projectReadRuntime.ts';
import type { SemanticRecordPort } from '../semanticRecords.ts';

interface DirectoryFixture {
  list: typeof listProjectAgents;
  port: SemanticRecordPort;
  projectId: string;
  containerId: string;
  fieldId: string;
  setEnabled(enabled: boolean): void;
}

/** 同一实例经历停用和重新启用，验证选择器看到的身份就是写入时核对的身份。 */
export function defineProjectAgentDirectoryContract(name: string, arrange: () => DirectoryFixture) {
  it(`${name} · 从项目目录选择执行者，停用后保留原值并拒绝新指派`, () => {
    const { list, port, projectId, containerId, fieldId, setEnabled } = arrange();
    const entries = () => list(projectId).filter(entry => entry.id.startsWith('specimen-'));
    expect(entries()).toEqual([
      { id: 'specimen-reader', displayName: '检验员', assignable: true },
      { id: 'specimen-archive', displayName: '归档', assignable: false },
    ]);
    expect(() => list('absent-project')).toThrow();

    const create = (agentId: string) => port.write({
      kind: 'create', containerId, expectedRevision: 0, positionKey: 'a0',
      cells: { [fieldId]: { value: { kind: 'actor', actor: { kind: 'agent', id: agentId } } } },
    });
    const [reader, archive] = entries();
    expect(create(archive.id)).toEqual({ kind: 'invalid_cell', fieldId });
    const original = create(reader.id);
    assert.equal(original.kind, 'written');

    setEnabled(false);
    expect(entries()).toEqual([]);
    expect(port.read(original.receipt.id)).toMatchObject({
      revision: original.receipt.revision,
      values: { [fieldId]: { kind: 'actor', actor: { kind: 'agent', id: reader.id } } },
    });
    expect(create(reader.id)).toEqual({ kind: 'invalid_cell', fieldId });
    setEnabled(true);
    expect(create(reader.id).kind).toBe('written');
  });
}
