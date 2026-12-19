import {
  DecisionAnswerResponseSchema, DecisionCardListSchema, DecisionCardSchema,
} from '@app/schemas/conversation-decisions';
import { apiFetch, getApiBaseUrl } from '@shared/services/aiService/common';
import type { DecisionCardPort } from '../definitions/decisionCardPort';

const DECISIONS_CHANGED_CHANNEL = 'conversation-decisions-changed';

async function request(path: string, init?: RequestInit): Promise<Response> {
  return apiFetch(`${await getApiBaseUrl()}/api/v1/conversation-decisions${path}`, init);
}

function assertOk(response: Response, operation: string): void {
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${operation}`);
}

/** App Server 的决策卡接口；对话和工作台共用。 */
export const decisionCardGateway: Pick<DecisionCardPort, 'list' | 'read' | 'answer' | 'loadImage' | 'watch'> = {
  async list(conversationId) {
    const response = await request(`?conversation_id=${encodeURIComponent(conversationId)}`);
    assertOk(response, 'list decision cards');
    return DecisionCardListSchema.parse(await response.json()).cards;
  },
  async read(cardId, signal) {
    const response = await request(`/${encodeURIComponent(cardId)}`, { signal });
    assertOk(response, 'read decision card');
    return DecisionCardSchema.parse(await response.json());
  },
  async answer(cardId, body) {
    const response = await request(`/${encodeURIComponent(cardId)}/answer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assertOk(response, 'answer decision card');
    return DecisionAnswerResponseSchema.parse(await response.json());
  },
  async loadImage(cardId, sha256, signal) {
    const response = await request(`/${encodeURIComponent(cardId)}/images/${sha256}`, { headers: { Accept: 'image/*' }, signal });
    if (response.status === 404) return null;
    assertOk(response, 'load decision image');
    return response.blob();
  },
  watch: onChange => window.electronAPI.on(DECISIONS_CHANGED_CHANNEL, () => onChange()) ?? (() => undefined),
};
