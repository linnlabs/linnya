import { apiFetch, getApiBaseUrl } from '@shared/services/aiService/common';
import { MessageWindowRequestError, type MessageWindowApiPort } from '../definitions/messageWindowApi';
import type { UiMessagesWindowDto, UiMessagesRefreshDto } from '../definitions/uiMessagesDto';
import { readUiMessagesWindowDto, readUiMessagesRefreshDto } from '../functions/uiMessagesDtoGuards';
import { isRecord } from '../../utils/typeGuards';
import { readWindowCollapseQuery } from './windowCollapseScope';

const DEFAULT_LIMIT = 80;

export const messageWindowApi: MessageWindowApiPort = {
  readRefresh(conversationId, query) {
    const { scope_changed: scopeChanged, ...range } = query;
    const params = new URLSearchParams({
      ...Object.fromEntries(Object.entries(range).map(([key, value]) => [key, String(value)])),
      ...(scopeChanged ? { scope_changed: 'true' } : {}),
      ...readWindowCollapseQuery(conversationId),
    });
    return requestWindow(conversationId, `ui-messages/refresh?${params.toString()}`, readUiMessagesRefreshDto);
  },

  readTail(conversationId, limit) {
    const params = new URLSearchParams({ limit: String(limit), ...readWindowCollapseQuery(conversationId) });
    return requestWindow(conversationId, `ui-messages/tail?${params.toString()}`);
  },

  readBefore(conversationId, cursor, limit) {
    const params = new URLSearchParams({
      cursor: String(cursor),
      limit: String(limit),
      ...readWindowCollapseQuery(conversationId),
    });
    return requestWindow(conversationId, `ui-messages/before?${params.toString()}`);
  },

  readAfter(conversationId, cursor, limit) {
    const params = new URLSearchParams({
      cursor: String(cursor),
      limit: String(limit),
      ...readWindowCollapseQuery(conversationId),
    });
    return requestWindow(conversationId, `ui-messages/after?${params.toString()}`);
  },

  readAround(conversationId, anchor, limit) {
    const params = new URLSearchParams({
      limit: String(limit),
      ...readWindowCollapseQuery(conversationId),
    });
    if (typeof anchor === 'string') params.set('anchor_message_id', anchor);
    else params.set('run_id', anchor.runId);
    return requestWindow(conversationId, `ui-messages/around?${params.toString()}`);
  },
};

export function readDefaultMessageWindowLimit(): number {
  return DEFAULT_LIMIT;
}

async function requestWindow(conversationId: string, path: string): Promise<UiMessagesWindowDto>;
async function requestWindow(conversationId: string, path: string, read: typeof readUiMessagesRefreshDto): Promise<UiMessagesRefreshDto>;
async function requestWindow(
  conversationId: string,
  path: string,
  read: typeof readUiMessagesRefreshDto = readUiMessagesWindowDto,
): Promise<UiMessagesRefreshDto> {
  let response: Response;
  try {
    const baseUrl = await getApiBaseUrl();
    const url = `${baseUrl}/api/v1/conversation/${encodeURIComponent(conversationId)}/${path}`;
    response = await apiFetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (cause) {
    throw new MessageWindowRequestError('request', undefined, cause);
  }

  // 非 JSON 的错误页也必须保留 HTTP 失败，不能被 JSON 解析异常掩盖。
  if (!response.ok && response.status !== 409) {
    throw new MessageWindowRequestError('http', response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause) {
    throw new MessageWindowRequestError('response-json', response.status, cause);
  }

  // 409 只用来答“历史还不能读”：preparing 等待重建，unavailable 表示本次启动不会再变。
  if (response.status === 409) {
    const dto = readResponse(payload, response.status, conversationId, path, readUiMessagesWindowDto);
    if (dto.success === false && 'status' in dto) {
      return dto;
    }
  }

  if (!response.ok) {
    throw new MessageWindowRequestError('http', response.status);
  }

  return readResponse(payload, response.status, conversationId, path, read);
}

function readResponse<T>(
  payload: unknown,
  httpStatus: number,
  conversationId: string,
  path: string,
  read: (payload: unknown) => T,
): T {
  try {
    return read(payload);
  } catch (cause) {
    // 只观察响应外形，不能把整段对话或服务端响应正文写进诊断日志。
    console.error('[MessageWindowApi] Response contract rejected', {
      conversationId,
      path,
      httpStatus,
      fields: isRecord(payload) ? Object.keys(payload) : [],
      messageCount: isRecord(payload) && Array.isArray(payload.messages) ? payload.messages.length : null,
    });
    throw new MessageWindowRequestError('response-contract', httpStatus, cause);
  }
}
