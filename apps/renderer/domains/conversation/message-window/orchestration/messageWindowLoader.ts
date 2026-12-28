import { getConversationClientNotices } from '../../features/client-notices/orchestration/conversationClientNotices';
import type { MessageWindowApiPort, MessageWindowAroundAnchor } from '../definitions/messageWindowApi';
import type { MessageWindowSnapshot } from '../definitions/messageWindow';
import type { UiMessagesWindowDto, UiMessagesWindowReadyDto } from '../definitions/uiMessagesDto';
import { mapUiMessagesWindowDtoToRows } from '../functions/mapUiMessageDto';
import { createMessageWindowSnapshot } from '../functions/windowSnapshot';
import { messageWindowApi, readDefaultMessageWindowLimit } from './messageWindowApi';
import { useMessageWindowStore } from '../store/messageWindowStore';
import type { MessageWindowLoadMode } from '../definitions/messageWindow';
import type { BaseMessage } from '../../types';
import { admitWindowAndLiveMessages } from '../functions/windowLiveMessageAdmission';
import { describeMessageWindowFailure } from '../functions/describeMessageWindowFailure';
import { publishConversationPerf } from '../../shared/observability/conversationPerf';

type MessageWindowStore = ReturnType<typeof useMessageWindowStore>;

export interface MessageWindowLoaderDeps {
  readonly api?: MessageWindowApiPort;
  readonly store?: MessageWindowStore;
  readonly readLiveMessages: (conversationId: string) => readonly BaseMessage[];
}

export interface LoadMessageWindowOptions {
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

/** 历史暂时读不到：preparing 在重建完成后可读；unavailable 是重建失败，本次运行不会再变。 */
export type MessageWindowNotReadyStatus = 'preparing' | 'unavailable';
export type LoadBeforeResult = 'prepended' | 'replaced' | MessageWindowNotReadyStatus | 'superseded';
export type LoadAfterResult = 'appended' | 'replaced' | MessageWindowNotReadyStatus | 'superseded';
export type LoadAroundResult = 'replaced' | MessageWindowNotReadyStatus | 'superseded';

interface MessageWindowRequestToken {
  readonly conversationId: string;
  readonly generation: number;
  readonly mode: MessageWindowLoadMode;
  readonly store: MessageWindowStore;
  readonly release: () => void;
}

const requestGenerations = new WeakMap<MessageWindowStore, number>();

function beginWindowRequest(
  store: MessageWindowStore,
  conversationId: string,
  mode: MessageWindowLoadMode,
  signal?: AbortSignal,
): MessageWindowRequestToken {
  signal?.throwIfAborted();
  const generation = (requestGenerations.get(store) ?? 0) + 1;
  requestGenerations.set(store, generation);
  store.startLoading(conversationId, mode);
  const abort = (): void => {
    if (!isCurrentWindowRequest(token)) return;
    requestGenerations.set(store, generation + 1);
    store.cancelLoading();
  };
  const token = {
    conversationId, generation, mode, store,
    release: () => signal?.removeEventListener('abort', abort),
  };
  signal?.addEventListener('abort', abort, { once: true });
  return token;
}

function isCurrentWindowRequest(token: MessageWindowRequestToken): boolean {
  return requestGenerations.get(token.store) === token.generation
    && token.store.conversationId === token.conversationId
    && token.store.status === 'loading'
    && token.store.loadingMode === token.mode;
}

function recordWindowFailure(request: MessageWindowRequestToken, error: unknown): void {
  const { failure, diagnostics } = describeMessageWindowFailure(error);
  const { store, conversationId, mode, generation } = request;
  console.error('[MessageWindowLoader] Window load failed', {
    conversationId,
    mode,
    generation,
    revision: store.revision,
    retainedRowCount: store.rows.length,
    ...diagnostics,
  });
  publishConversationPerf({
    kind: 'history-load',
    phase: 'window-error',
    conversationId,
    details: {
      mode,
      generation,
      revision: store.revision,
      stage: diagnostics.stage,
      errorName: diagnostics.errorName,
      httpStatus: diagnostics.httpStatus ?? null,
    },
  });
  store.setError(conversationId, failure);
}

export async function refreshCurrentWindow(
  conversationId: string,
  deps: MessageWindowLoaderDeps,
  isObservationCurrent: () => boolean = () => true,
): Promise<'updated' | 'unchanged' | MessageWindowNotReadyStatus | 'superseded'> {
  const store = deps.store ?? useMessageWindowStore();
  if (store.conversationId === null && store.status === 'idle' && deps.readLiveMessages(conversationId).length > 0) {
    return adoptFirstWindow(conversationId, deps, store, isObservationCurrent);
  }
  if (store.conversationId !== conversationId || store.status !== 'ready' || store.revision === null) {
    return 'superseded';
  }
  const rows = store.rows;
  const revision = store.revision;
  const generation = requestGenerations.get(store);
  const dto = await (deps.api ?? messageWindowApi).readRefresh(conversationId, {
    known_revision: revision,
    first_sort_seq: rows[0]?.sortSeq ?? 0,
    last_sort_seq: rows[rows.length - 1]?.sortSeq ?? 0,
    follow_tail: !store.hasMoreAfter,
  });
  // 分页、导航、编辑或新的 transport 已接管窗口时，迟到的后台快照不能覆盖它。
  if (!isObservationCurrent() || requestGenerations.get(store) !== generation
    || store.conversationId !== conversationId || store.status !== 'ready'
    || store.rows !== rows || store.revision !== revision) return 'superseded';
  if ('status' in dto) {
    if (dto.status === 'unchanged') return 'unchanged';
    // 重建期间保留已读窗口，下一次观察继续读取，不制造 loading 闪烁或滚动跳转。
    if (dto.status === 'preparing') return 'preparing';
    // 重建失败不会在本次运行恢复，继续保留旧窗口只会让后台观察一直重试。
    return applyWindowFailure(dto, store);
  }
  if (dto.success === false) return applyWindowFailure(dto, store);
  applyWindowResponse(dto, store, 'replace', deps.readLiveMessages);
  return 'updated';
}

/**
 * 在本窗口新建的对话只有实时消息，从没读过历史窗口，也就没有 revision 可以比较；别处写入的新一轮
 * （主控被叫醒、决策答复送达、外部命令）会一直不出现。后台检查时先接纳一次正式窗口，之后照常按 revision 检查。
 * 不进入 loading：画面上的实时消息原样留着，与打开过的对话结束一轮后的刷新走同一套合并。
 */
async function adoptFirstWindow(
  conversationId: string,
  deps: MessageWindowLoaderDeps,
  store: MessageWindowStore,
  isObservationCurrent: () => boolean,
): Promise<'updated' | MessageWindowNotReadyStatus | 'superseded'> {
  const generation = requestGenerations.get(store);
  const dto = await (deps.api ?? messageWindowApi).readTail(conversationId, readDefaultMessageWindowLimit());
  if (!isObservationCurrent() || requestGenerations.get(store) !== generation
    || store.conversationId !== null || store.status !== 'idle') return 'superseded';
  if (dto.success === false) {
    return 'status' in dto && dto.status === 'preparing' ? 'preparing' : applyWindowFailure(dto, store);
  }
  applyWindowResponse(dto, store, 'replace', deps.readLiveMessages);
  return 'updated';
}

/**
 * 收起范围变了（用户点开或收起一轮）：按新范围重读当前这一段窗口。
 *
 * 这是一次正式的窗口请求，不是后台刷新：收起时界面先把过程行隐去，内容一下子变短，
 * 如果窗口仍是 ready，视图会立刻去补页，和这次重读同时改窗口。占住加载状态后，
 * 补页等重读完成、窗口内容确定了再判断。对话没有新内容时 revision 不变，所以带 scope_changed。
 */
export async function reloadWindowScope(
  conversationId: string,
  deps: MessageWindowLoaderDeps,
): Promise<'replaced' | MessageWindowNotReadyStatus | 'superseded'> {
  const store = deps.store ?? useMessageWindowStore();
  if (store.conversationId !== conversationId || store.status !== 'ready' || store.revision === null) {
    return 'superseded';
  }
  const rows = store.rows;
  const range = {
    known_revision: store.revision,
    first_sort_seq: rows[0]?.sortSeq ?? 0,
    last_sort_seq: rows[rows.length - 1]?.sortSeq ?? 0,
    // 从窗口第一行起读到装满为止，不以原来的末行为界：收起一轮后，原末行之前可能只剩一两行，
    // 这一轮的最终回答和后面的轮次都在它之后。
    follow_tail: true,
    scope_changed: true,
  };
  const request = beginWindowRequest(store, conversationId, 'scope');
  try {
    const dto = await (deps.api ?? messageWindowApi).readRefresh(conversationId, range);
    if (!isCurrentWindowRequest(request)) return 'superseded';
    if ('status' in dto) {
      if (dto.status === 'unavailable') return applyWindowFailure(dto, store);
      // 重建期间保留已读窗口；用户的选择已经记下，下一次读取会按它来。
      store.cancelLoading();
      return 'preparing';
    }
    if (dto.success === false) return applyWindowFailure(dto, store);
    applyWindowResponse(dto, store, 'replace', deps.readLiveMessages);
    return 'replaced';
  } catch (error) {
    if (isCurrentWindowRequest(request)) recordWindowFailure(request, error);
    throw error;
  } finally {
    request.release();
  }
}

export async function loadTail(
  conversationId: string,
  options: LoadMessageWindowOptions & { readonly mode?: 'tail' | 'reconcile' },
  deps: MessageWindowLoaderDeps,
): Promise<void> {
  const store = deps.store ?? useMessageWindowStore();
  const api = deps.api ?? messageWindowApi;
  const limit = options.limit ?? readDefaultMessageWindowLimit();
  const request = beginWindowRequest(store, conversationId, options.mode ?? 'tail', options.signal);

  try {
    const dto = await api.readTail(conversationId, limit);
    if (!isCurrentWindowRequest(request)) return;
    if (dto.success === false) {
      applyWindowFailure(dto, store);
      return;
    }
    applyWindowResponse(dto, store, 'replace', deps.readLiveMessages);
  } catch (error) {
    options.signal?.throwIfAborted();
    if (isCurrentWindowRequest(request)) {
      recordWindowFailure(request, error);
    }
    throw error;
  } finally {
    request.release();
  }
}

export async function loadBefore(
  conversationId: string,
  cursor: number,
  options: LoadMessageWindowOptions,
  deps: MessageWindowLoaderDeps,
): Promise<LoadBeforeResult> {
  const store = deps.store ?? useMessageWindowStore();
  const api = deps.api ?? messageWindowApi;
  const limit = options.limit ?? readDefaultMessageWindowLimit();
  const expectedRevision = store.conversationId === conversationId ? store.revision : null;
  const request = beginWindowRequest(store, conversationId, 'before', options.signal);

  try {
    const dto = await api.readBefore(conversationId, cursor, limit);
    if (!isCurrentWindowRequest(request)) return 'superseded';
    if (dto.success === false) return applyWindowFailure(dto, store);
    if (expectedRevision !== null && dto.revision !== expectedRevision) {
      const tailDto = await api.readTail(conversationId, limit);
      if (!isCurrentWindowRequest(request)) return 'superseded';
      if (tailDto.success === false) return applyWindowFailure(tailDto, store);
      applyWindowResponse(tailDto, store, 'replace', deps.readLiveMessages);
      return 'replaced';
    }
    applyWindowResponse(dto, store, 'prepend', deps.readLiveMessages);
    return 'prepended';
  } catch (error) {
    options.signal?.throwIfAborted();
    if (isCurrentWindowRequest(request)) {
      recordWindowFailure(request, error);
    }
    throw error;
  } finally {
    request.release();
  }
}

export async function loadAfter(
  conversationId: string,
  cursor: number,
  options: LoadMessageWindowOptions,
  deps: MessageWindowLoaderDeps,
): Promise<LoadAfterResult> {
  const store = deps.store ?? useMessageWindowStore();
  const api = deps.api ?? messageWindowApi;
  const limit = options.limit ?? readDefaultMessageWindowLimit();
  const expectedRevision = store.conversationId === conversationId ? store.revision : null;
  const request = beginWindowRequest(store, conversationId, 'after', options.signal);

  try {
    const dto = await api.readAfter(conversationId, cursor, limit);
    if (!isCurrentWindowRequest(request)) return 'superseded';
    if (dto.success === false) return applyWindowFailure(dto, store);
    if (expectedRevision !== null && dto.revision !== expectedRevision) {
      const tailDto = await api.readTail(conversationId, limit);
      if (!isCurrentWindowRequest(request)) return 'superseded';
      if (tailDto.success === false) return applyWindowFailure(tailDto, store);
      applyWindowResponse(tailDto, store, 'replace', deps.readLiveMessages);
      return 'replaced';
    }
    applyWindowResponse(dto, store, 'append', deps.readLiveMessages);
    return 'appended';
  } catch (error) {
    options.signal?.throwIfAborted();
    if (isCurrentWindowRequest(request)) {
      recordWindowFailure(request, error);
    }
    throw error;
  } finally {
    request.release();
  }
}

export async function loadAround(
  conversationId: string,
  anchor: MessageWindowAroundAnchor,
  options: LoadMessageWindowOptions,
  deps: MessageWindowLoaderDeps,
): Promise<LoadAroundResult> {
  const store = deps.store ?? useMessageWindowStore();
  const api = deps.api ?? messageWindowApi;
  const limit = options.limit ?? readDefaultMessageWindowLimit();
  const request = beginWindowRequest(store, conversationId, 'around', options.signal);

  try {
    const dto = await api.readAround(conversationId, anchor, limit);
    if (!isCurrentWindowRequest(request)) return 'superseded';
    if (dto.success === false) return applyWindowFailure(dto, store);
    applyWindowResponse(dto, store, 'replace', deps.readLiveMessages);
    return 'replaced';
  } catch (error) {
    options.signal?.throwIfAborted();
    if (isCurrentWindowRequest(request)) {
      recordWindowFailure(request, error);
    }
    throw error;
  } finally {
    request.release();
  }
}

/**
 * success=false 的窗口答复：历史读不到时记下状态并返回原因；unavailable 是终态，不等待 ready 事件。
 * 其他失败（锚点不存在）照旧抛出，由加载边界记录为读取错误。
 */
function applyWindowFailure(
  dto: Extract<UiMessagesWindowDto, { readonly success: false }>,
  store: MessageWindowStore,
): MessageWindowNotReadyStatus {
  if (!('status' in dto)) throw new Error(dto.error);
  if (dto.status === 'unavailable') {
    store.setUnavailable(dto.conversation_id);
  } else {
    store.setPreparing(dto.conversation_id);
  }
  return dto.status;
}

function applyWindowResponse(
  dto: UiMessagesWindowReadyDto,
  store: MessageWindowStore,
  mode: 'replace' | 'prepend' | 'append',
  readLiveMessages: MessageWindowLoaderDeps['readLiveMessages'],
): void {
  getConversationClientNotices().acknowledgeVisible(dto.messages.flatMap(message => message.message_type === 'client_notice' ? [message.payload.notice_id] : []));
  const snapshot = buildSnapshot(dto);
  const liveMessages = readLiveMessages(snapshot.conversationId);
  admitWindowAndLiveMessages(snapshot.rows, liveMessages);
  if (mode === 'prepend') {
    store.prependSnapshot(snapshot);
    return;
  }
  if (mode === 'append') {
    store.appendSnapshot(snapshot);
    return;
  }
  store.replaceWithSnapshot(snapshot);
}

function buildSnapshot(dto: UiMessagesWindowReadyDto): MessageWindowSnapshot {
  const rows = mapUiMessagesWindowDtoToRows(dto);
  return createMessageWindowSnapshot(dto, rows);
}
