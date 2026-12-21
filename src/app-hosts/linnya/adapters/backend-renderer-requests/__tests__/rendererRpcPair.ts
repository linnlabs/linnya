import path from 'node:path';
import { PassThrough } from 'node:stream';

import { createAppServerRpcPeer } from '../../../app-server-rpc';
import {
  createBackendRendererRequestRegistry,
  createBackendRendererRequestRpcGateway,
  createBackendRendererRequestRpcHandlers,
} from '..';

const OPERATION_ID = '018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d20';
const TOKEN = '0'.repeat(32);

export function createPair(
  mailboxRoot: string,
  register: (registry: ReturnType<typeof createBackendRendererRequestRegistry>) => void,
  inspect?: (side: 'request' | 'response', directory: string) => Promise<void>,
) {
  const registry = createBackendRendererRequestRegistry();
  register(registry);
  const desktopToBackend = new PassThrough();
  const backendToDesktop = new PassThrough();
  const backendPeer = createAppServerRpcPeer({
    input: desktopToBackend,
    output: backendToDesktop,
    handlers: createBackendRendererRequestRpcHandlers({ registry, mailboxRoot }),
  });
  const desktopPeer = createAppServerRpcPeer({
    input: backendToDesktop,
    output: desktopToBackend,
    handlers: new Map(),
  });
  const gateway = createBackendRendererRequestRpcGateway({
    rpc: {
      async request(method, payload, options) {
        const directory = path.join(mailboxRoot, OPERATION_ID);
        await inspect?.('request', directory);
        const response = await desktopPeer.request(method, payload, options);
        await inspect?.('response', directory);
        return response;
      },
    },
    mailboxRoot,
    createOperationId: () => OPERATION_ID,
    createToken: () => TOKEN,
  });
  return {
    gateway,
    dispose() {
      desktopPeer.dispose();
      backendPeer.dispose();
      desktopToBackend.destroy();
      backendToDesktop.destroy();
    },
  };
}
