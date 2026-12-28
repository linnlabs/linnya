import {
  InboxAutomationResponseSchema,
  type InboxAutomationRequest,
  type InboxAutomationResponse,
  type InboxListRequest,
  type InboxPage,
} from '@app/schemas/inbox';

import { inboxClient } from '../../../adapters/inboxClient';

/** 来件登记特性与 Preload 的最小契约，便于单测注入替身而不改动既有 inbox 模块。 */
export interface InboxRegistrationClient {
  isAvailable(): boolean;
  automation(request: InboxAutomationRequest): Promise<InboxAutomationResponse>;
  listItems(request: InboxListRequest): Promise<InboxPage>;
  onChanged(callback: (projectId: string) => void): () => void;
}

/**
 * 来件登记跨进程客户端。
 * 每次返回均以 `@app/schemas/inbox` 严格解析，不猜测或补全任何字段。
 */
export const inboxRegistrationClient: InboxRegistrationClient = {
  isAvailable(): boolean {
    const api = window.electronAPI?.inbox;
    return Boolean(api && typeof api.automation === 'function' && typeof api.list === 'function');
  },

  async automation(request: InboxAutomationRequest): Promise<InboxAutomationResponse> {
    return InboxAutomationResponseSchema.parse(await window.electronAPI.inbox.automation(request));
  },

  listItems: inboxClient.list,
  onChanged: callback => window.electronAPI.inbox.onRegistrationChanged(callback),
};
