import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import type { SemanticRecordPort } from '../semanticRecords.ts';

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
      expect(port.readCellSource(id,text)).toEqual({kind:'run',runId:'owner-run',toolCallId:'first'});
      withCaller('owner','second',() => {
        expect(port.write({kind:'set',id,expectedRevision:3,cells:{[text]:{value:'已核对'}}})).toMatchObject({receipt:{revision:3}});
        expect(port.readCellSource(id,text)).toEqual({kind:'run',runId:'owner-run',toolCallId:'second'});
        expect(port.write({kind:'release',id,expectedRevision:3})).toEqual({kind:'written',receipt:{id,revision:4}});
        expect(port.read(id)).toMatchObject({claimedByConversationId:null,lastActivityAt:null});
      });
      withCaller('peer','later',() => expect(port.write(claim,intent)).toEqual({kind:'claimed_by_other',id,currentRevision:3}));
      withCaller('external','third',() => {
        expect(port.readCaller()).toEqual({kind:'external',conversationId:'external',runId:'external-run',agentId:null});
        expect(port.write({...claim,expectedRevision:4})).toEqual({kind:'written',receipt:{id,revision:5}});
      });
    });

    it('只有领取对话访问活动行才续时，届满六十秒写一次且不推进内容版本', () => {
      let at = 1_000_000;
      const clock = vi.spyOn(Date,'now').mockImplementation(() => at);
      try {
        const {port,containerId,text,withCaller} = arrange();
        const created = port.write({kind:'create',containerId,expectedRevision:0,positionKey:'a0',cells:{}});
        assert.equal(created.kind,'written');
        const {id} = created.receipt;
        const query = {containerId,sort:{kind:'manual'}} as const;
        const window = () => port.readWindow({query,limit:1,fieldIds:[]});
        withCaller('owner','accept',() => port.write({kind:'claim',id,expectedRevision:1}));
        const first = at;
        at += 59_999;
        expect(withCaller('owner','read',() => port.read(id)?.lastActivityAt)).toBe(first);
        at++;
        withCaller('peer','edit',() => {
          expect(window()).toMatchObject({rows:[{lastActivityAt:first}]});
          expect(port.write({kind:'set',id,expectedRevision:2,cells:{[text]:{value:'另一对话的补充'}}})).toMatchObject({receipt:{revision:3}});
        });
        withCaller('owner','browse',() => {
          port.count(query);
          port.locate(query,0);
        });
        expect(port.read(id)?.lastActivityAt).toBe(first);
        expect(withCaller('owner','read',window)).toMatchObject({rows:[{lastActivityAt:at,revision:3}]});
        at += 60_000;
        withCaller('owner','edit',() => port.write({kind:'set',id,expectedRevision:3,cells:{[text]:{value:'另一对话的补充'}}}));
        expect(port.read(id)).toMatchObject({lastActivityAt:at,revision:3});
        at += 60_000;
        withCaller('owner','inspect',() => port.readCellSource(id,text));
        expect(port.read(id)?.lastActivityAt).toBe(at);
        at += 60_000;
        expect(withCaller('owner','reopen',() => port.read(id))).toMatchObject({lastActivityAt:at,revision:3});
      } finally { clock.mockRestore(); }
    });
  });
}
