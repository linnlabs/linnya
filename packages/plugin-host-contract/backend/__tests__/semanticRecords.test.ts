import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import { defineDocumentRecordCopyContract, defineDocumentRecordTagContract, defineSemanticRecordContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';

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
