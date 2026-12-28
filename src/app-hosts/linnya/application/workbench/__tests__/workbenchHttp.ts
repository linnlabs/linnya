import { once } from 'node:events';
import express from 'express';
import { createWorkbenchRouter } from 'src/features/workbench/workbenchRouter';
import type { WorkbenchBatches, WorkbenchPorts } from '..';

export async function startWorkbenchHttp(ports: WorkbenchPorts, batches: Pick<WorkbenchBatches, 'pending' | 'reply'> = {
  pending: () => null, reply: async () => 'closed',
}) {
  const server = express().use('/api/v1/workbench', createWorkbenchRouter(ports, batches)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('没有监听端口');
  return {
    close: () => { server.close(); },
    request: (path: string, method = 'GET', body?: unknown) => fetch(`http://127.0.0.1:${address.port}/api/v1/workbench${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  };
}
