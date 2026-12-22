import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import type { RecordClaimFixture } from './semanticRecordClaimContract.ts';
import type { SemanticRecordCaller } from '../semanticRecords.ts';
import { defineRecordClaimRevocationContract, defineProjectAgentDirectoryContract, defineRecordClaimContract, defineDocumentRecordCopyContract, defineRecordSystemFieldContract, defineDocumentRecordTagContract, defineSemanticRecordContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';

defineSemanticRecordContract('记录存储 · 内存', () => {
  const containerId = 'container-a';
  const otherContainerId = 'container-b';
  const port = createSemanticRecordTestRuntime({ projectId: 'project', tags:[{id:'samples',containerIds:[containerId,otherContainerId]}], documents: [containerId, otherContainerId].map(id => ({
    id, revision: 0, inTrash: false, container: true,
  })) });
  const fields = port.fields('samples');
  return { project:'project', port, containerId, otherContainerId, fields, text: fields.create({name:'品名',valueType:'text'}).id, number: fields.create({name:'价格',valueType:'number'}).id, links: fields.create({name:'参照',valueType:'object_refs'}).id };

});

defineDocumentRecordTagContract('内存', () => {
  const port = createSemanticRecordTestRuntime({projectId:'p', documents:['first','second','manual'].map(id => ({id,container:true,
    revision:0,inTrash:false,...(id !== 'manual' ? {ownsRecordTag:true as const} : {})}))});
  return {port, first:'first', second:'second', manual:'manual', fields:port.fields};
});

defineDocumentRecordCopyContract('内存', () => {
  const port = createSemanticRecordTestRuntime({projectId:'p',tags:[{id:'common',containerIds:['samples','archive']}],documents:['samples','archive'].map(id => ({id,revision:0,inTrash:false,container:true,ownsRecordTag:true}))});
  return {port,original:'samples',external:'archive',sharedTag:'common',fields:port.fields,duplicate:async id => port.duplicateDocument(id)};
});

defineRecordSystemFieldContract('内存系统列', () => {
  const user: SemanticRecordCaller = {kind:'user',conversationId:null,runId:null,agentId:null};
  let caller = user;
  const port = createSemanticRecordTestRuntime({projectId:'p',caller:() => caller,documents:['samples','archive'].map(id => ({id,revision:0,inTrash:false,container:true,ownsRecordTag:true}))});
  return {port,containerId:'samples',otherContainerId:'archive',fields:port.fields,duplicate:async id => port.duplicateDocument(id),
    as(who,operation) {
      caller = {kind:who === 'agent' ? 'run' : 'external',conversationId:who,runId:`${who}-run`,agentId:who === 'agent' ? 'reviewer' : null};
      try { return operation(); } finally { caller = user; }
    }};
});

function claimFixture() {
  const containerId = 'specimens';
  let caller: SemanticRecordCaller & {toolCallId?:string} = {kind:'user',conversationId:null,runId:null,agentId:null};
  const port = createSemanticRecordTestRuntime({projectId:'p', caller:() => caller,
    documents:[{id:containerId,container:true,inTrash:false,revision:0}], tags:[{id:'samples',containerIds:[containerId]}]});
  const text = port.fields('samples').create({name:'说明',valueType:'text'}).id;
  const reason = port.fields('samples').create({ name: '处理原因', valueType: 'text' }).id;
  const withCaller: RecordClaimFixture['withCaller'] = (who,toolCallId,operation) => {
    const previous = caller;
    caller = {kind:who === 'owner' ? 'subrun' : who === 'peer' ? 'run' : 'external',
      conversationId:who,runId:`${who}-run`,agentId:who === 'external' ? null : 'reviewer',toolCallId};
    try { return operation(); } finally { caller = previous; }
  };
  const state = port.fields('samples').create({ name: '处理状态', valueType: 'text' }).id;
  return { port, containerId, text, state, reason, project: 'p', withCaller, withUserAction: port.withUserClaimRevocation };
}
defineRecordClaimContract('内存记录领取', claimFixture);
defineRecordClaimRevocationContract('内存收回领取', claimFixture);

defineProjectAgentDirectoryContract('内存', () => {
  const projectId = 'specimens';
  const containerId = 'collection';
  let enabled = true;
  const port = createSemanticRecordTestRuntime({
    projectId,
    documents: [{ id: containerId, revision: 0, inTrash: false, container: true }],
    tags: [{ id: 'samples', containerIds: [containerId] }],
    agentDirectory: () => enabled ? [
      { id: 'specimen-reader', displayName: '检验员', assignable: true },
      { id: 'specimen-archive', displayName: '归档', assignable: false },
    ] : [],
  });
  const fieldId = port.fields('samples').create({ name: '执行者', valueType: 'actor' }).id;
  return { projectId, containerId, fieldId, port, list: port.listProjectAgents, setEnabled(next) { enabled = next; } };
});
