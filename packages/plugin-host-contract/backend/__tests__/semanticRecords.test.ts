import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import { defineSemanticRecordContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';

defineSemanticRecordContract('记录存储 · 内存', () => {
  const containerId = 'container-a';
  const otherContainerId = 'container-b';
  const port = createSemanticRecordTestRuntime({ projectId: 'project', documents: [containerId, otherContainerId].map(id => ({
    id, revision: 0, inTrash: false, container: true,
  })) });
  return { port, containerId, otherContainerId, text: 'text', number: 'amount', links: 'links' };
});
