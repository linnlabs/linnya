import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import type { SemanticRecordNotification } from '../semanticRecords.ts';
import type { SemanticRecordContractFixture } from './semanticRecordContract.ts';

export function defineRecordSubscriptionScenarios(fixture: () => SemanticRecordContractFixture) {
  it('两个容器的一批写只刷新一次，容器订阅只看本容器；重放和部分失败均静默', async () => {
    const { port, project, containerId, otherContainerId } = fixture();
    const all: SemanticRecordNotification[] = [],
      local: SemanticRecordNotification[] = [];
    const broken = port.subscribe(null, () => {
      throw new Error('展示已关闭');
    });
    const stop = port.subscribe(null, event => all.push(event));
    const stopLocal = port.subscribe(containerId, event => local.push(event));
    const add = (containerId: string) =>
      ({ kind: 'create', expectedRevision: 0, containerId, positionKey: 'a0', cells: {} }) as const;
    const changes = [add(containerId), add(otherContainerId)];
    const batch = port.writeBatch(changes, { idempotencyKey: 'import' });
    assert.equal(batch.kind, 'written');
    expect(port.writeBatch(changes, { idempotencyKey: 'import' })).toEqual(batch);
    expect(
      port.writeBatch([add(containerId), { kind: 'trash', id: 'missing', expectedRevision: 1 }])
        .kind
    ).toBe('rejected');
    await Promise.resolve();
    const containers = [containerId, otherContainerId].map((containerId, i) => ({
      containerId,
      rowIds: [batch.receipts[i].id],
    }));
    expect(all).toHaveLength(1);
    expect(all[0]).toEqual({
      projectId: project,
      definitionChanged: false,
      containers: expect.arrayContaining(containers),
    });
    expect(all[0].containers).toHaveLength(2);
    expect(local).toEqual([
      { projectId: project, definitionChanged: false, containers: containers.slice(0, 1) },
    ]);
    stop();
    stopLocal();
    broken();
    port.write(add(containerId));
    await Promise.resolve();
    expect(all).toHaveLength(1);
    expect(local).toHaveLength(1);
  });
  it('连续的提交分别刷新；移动、回收、恢复和大批导入失效整窗，改列单独报告定义变化', async () => {
    const { port, fields, project, containerId, text } = fixture();
    const events: SemanticRecordNotification[] = [];
    const stop = port.subscribe(containerId, event => events.push(event));
    const add = {
      kind: 'create',
      expectedRevision: 0,
      containerId,
      positionKey: 'a0',
      cells: {},
    } as const;
    const first = port.write(add);
    assert.equal(first.kind, 'written');
    const { id } = first.receipt;
    const patch = {
      kind: 'set',
      id,
      cells: { [text]: { value: '复查' } },
      expectedRevision: 1,
    } as const;
    expect(port.writeBatch([patch, { ...patch, expectedRevision: 2 }]).kind).toBe('written');
    expect(port.write({ kind: 'move', id, expectedRevision: 2, positionKey: 'a2' }).kind).toBe(
      'written'
    );
    expect(port.write({ kind: 'trash', id, expectedRevision: 2 }).kind).toBe('written');
    expect(port.write({ kind: 'restore', id, expectedRevision: 3 }).kind).toBe('written');
    expect(port.writeBatch(Array.from({ length: 101 }, () => add)).kind).toBe('written');
    fields.rename(text, '复核意见');
    await Promise.resolve();
    const change = (rowIds: string[] | null) => ({
      projectId: project,
      definitionChanged: false,
      containers: [{ containerId, rowIds }],
    });
    expect(events).toEqual([
      change([id]),
      change([id]),
      change(null),
      change(null),
      change(null),
      change(null),
      { projectId: project, definitionChanged: true, containers: [] },
    ]);
    stop();
  });
}
