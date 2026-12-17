import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import type { SemanticRecordPort, SemanticRecordWindowResult } from '../semanticRecords.ts';

export interface RecordClaimFixture {
  port: SemanticRecordPort;
  containerId: string;
  text: string;
  /** 两个对话使用同一具名 Agent；外部调用有可信运行，但没有 Agent 定义。 */
  withCaller<T>(who: 'owner' | 'peer' | 'external', toolCallId: string, operation: () => T): T;
}

export function defineRecordClaimContract(name: string, arrange: () => RecordClaimFixture) {
  describe(name, () => {
    it('按当前调用身份领取与释放，共享原子批、版本和回执', () => {
      const {port,containerId,text,withCaller} = arrange();
      const created = port.write({kind:'create', containerId, expectedRevision:0, positionKey:'a0', cells:{}});
      assert.equal(created.kind,'written');
      const {id} = created.receipt;
      const claim = {kind:'claim',id,expectedRevision:1} as const;
      const intent = {idempotencyKey:'accept'};
      expect(port.readCaller()).toEqual({kind:'user',conversationId:null,runId:null,agentId:null});
      expect(port.write(claim,intent)).toEqual({kind:'caller_unavailable'});
      withCaller('owner','first',() => {
        expect(port.readCaller()).toEqual({kind:'subrun',conversationId:'owner',runId:'owner-run',agentId:'reviewer'});
        const edit = {kind:'set',id,expectedRevision:2,cells:{[text]:{value:'已核对'}}} as const;
        expect(port.writeBatch([claim,edit,{...edit,expectedRevision:1}])).toMatchObject({kind:'rejected',changeIndex:2});
        expect(port.read(id)).toMatchObject({claimedByConversationId:null,lastActivityAt:null,revision:1,values:{}});
        expect(port.readCellSource(id,text)).toBeNull();
        expect(port.writeBatch([claim,edit],intent)).toEqual({kind:'written',receipts:[{id,revision:2},{id,revision:3}]});
        expect(port.write({...claim,expectedRevision:3})).toEqual({kind:'written',receipt:{id,revision:3}});
        expect(port.write(claim)).toEqual({kind:'revision_conflict',id,currentRevision:3});
      });
      withCaller('peer','other',() => {
        expect(port.readCaller()).toMatchObject({conversationId:'peer',agentId:'reviewer'});
        expect(port.write(claim,intent)).toEqual({kind:'claimed_by_other',id,currentRevision:3});
        expect(port.write({kind:'release',id,expectedRevision:3})).toEqual({kind:'claimed_by_other',id,currentRevision:3});
      });
      expect(port.readCellSource(id,text)).toMatchObject({kind:'run',runId:'owner-run',toolCallId:'first'});
      withCaller('owner','second',() => {
        expect(port.write({kind:'set',id,expectedRevision:3,cells:{[text]:{value:'已核对'}}})).toMatchObject({receipt:{revision:3}});
        expect(port.readCellSource(id,text)).toMatchObject({kind:'run',runId:'owner-run',toolCallId:'second'});
        expect(port.write({kind:'release',id,expectedRevision:3})).toEqual({kind:'written',receipt:{id,revision:4}});
        expect(port.read(id)).toMatchObject({claimedByConversationId:null,lastActivityAt:null});
      });
      withCaller('peer','later',() => expect(port.write(claim,intent)).toEqual({kind:'claimed_by_other',id,currentRevision:3}));
      withCaller('external','third',() => {
        expect(port.readCaller()).toEqual({kind:'external',conversationId:'external',runId:'external-run',agentId:null});
        expect(port.write({...claim,expectedRevision:4})).toEqual({kind:'written',receipt:{id,revision:5}});
      });
    });

    it('领取九十分钟后查看行和重读订阅窗口，仍显示领取时刻', async () => {
      const claimedAt = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(claimedAt);
      try {
        const { port, containerId, text, withCaller } = arrange();
        const created = port.write({ kind: 'create', containerId, expectedRevision: 0, positionKey: 'a0',
          cells: { [text]: { value: '待复核' } } });
        assert.equal(created.kind, 'written');
        const { id } = created.receipt;
        const query = { containerId, sort: { kind: 'manual' } } as const;
        const window = () => port.readWindow({ query, limit: 1, fieldIds: [text] });
        const expected = { id, claimedByConversationId: 'owner', lastActivityAt: claimedAt, revision: 2 };
        const refreshes: SemanticRecordWindowResult[] = [];
        const stop = port.subscribe(containerId, () => {
          refreshes.push(withCaller('owner', 'refresh', window));
        });
        try {
          const claim = withCaller('owner', 'accept', () => port.write({ kind: 'claim', id, expectedRevision: 1 }));
          expect(claim).toEqual({ kind: 'written', receipt: { id, revision: 2 } });
          clock.mockReturnValue(claimedAt + 90 * 60_000);
          withCaller('owner', 'inspect', () => {
            expect(window()).toMatchObject({ rows: [expected] });
            expect(port.read(id)).toMatchObject(expected);
            expect(port.count(query).total).toBe(1);
            expect(port.locate(query, 0)).toMatchObject({ kind: 'located', cursor: { key: id } });
            expect(port.find(query, { fieldIds: [text], text: '复核', fromIndex: 0, limit: 1 }).indices).toEqual([0]);
            expect(port.groups(query, text).groups).toEqual([{ key: '待复核', count: 1, label: '待复核' }]);
            expect(port.readCellSource(id, text)).toMatchObject({ kind: 'user' });
          });
          // 领取通知在时钟推进后交付。订阅者重读也不能产生第二次通知。
          await Promise.resolve();
          await Promise.resolve();
          expect(refreshes).toMatchObject([{ kind: 'page', rows: [expected] }]);
          expect(port.read(id)).toMatchObject(expected);
        } finally { stop(); }
      } finally { clock.mockRestore(); }
    });

    it('领取者写入或再次领取时按六十秒节流，其他对话写入保留活动时间', () => {
      const first = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(first);
      try {
        const { port, containerId, text, withCaller } = arrange();
        const created = port.write({ kind: 'create', containerId, expectedRevision: 0, positionKey: 'a0', cells: {} });
        assert.equal(created.kind, 'written');
        const { id } = created.receipt;
        const claim = (expectedRevision: number) => withCaller('owner', 'accept', () =>
          port.write({ kind: 'claim', id, expectedRevision }));
        const edit = (who: 'owner' | 'peer', expectedRevision: number, value: string) => withCaller(who, 'edit', () =>
          port.write({ kind: 'set', id, expectedRevision, cells: { [text]: { value } } }));
        expect(claim(1)).toMatchObject({ receipt: { revision: 2 } });
        clock.mockReturnValue(first + 59_999);
        expect(edit('owner', 2, '初检')).toMatchObject({ receipt: { revision: 3 } });
        expect(port.read(id)?.lastActivityAt).toBe(first);
        clock.mockReturnValue(first + 60_000);
        expect(edit('peer', 3, '复检')).toMatchObject({ receipt: { revision: 4 } });
        expect(port.read(id)?.lastActivityAt).toBe(first);
        expect(edit('owner', 4, '复检')).toMatchObject({ receipt: { revision: 4 } });
        expect(port.read(id)).toMatchObject({ lastActivityAt: first + 60_000, revision: 4 });
        clock.mockReturnValue(first + 120_000);
        expect(claim(4)).toMatchObject({ receipt: { revision: 4 } });
        expect(port.read(id)).toMatchObject({ lastActivityAt: first + 120_000, revision: 4 });
      } finally { clock.mockRestore(); }
    });
  });
}
