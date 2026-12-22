import { AsyncLocalStorage } from 'node:async_hooks';
import { HostNotificationSummarySchema, type RecordClaimRevocationTarget } from '@app/schemas';
import { createRecordClaimInteraction, type RevocationRequest } from '../record-claims/interaction.ts';
import { duplicateFieldValue, SemanticRecordGeneratedSourceSchema, recordClaimFailure, recordActivityDue, copyRecordValue, recordNotification, type RecordNotificationFact, type SemanticRecordNotification, invalidRecordQuery, type RecordQueryField, type SemanticGeneratedKind, type SemanticRecordStamp, stampValue, type SemanticValueType, SemanticLayerError } from '@app/schemas/semantic-field-values';
import type { ProjectAgentEntry } from '../projectReadRuntime.ts';
import type { SemanticFieldPort } from '../semanticFields.ts';
import { createInMemorySemanticFields, type TestFieldTag } from './inMemorySemanticFields.ts';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  SemanticRecord, SemanticRecordCaller, SemanticRecordAssertion, SemanticRecordBatchResult, SemanticRecordCellSource, SemanticRecordChange,
  SemanticRecordHistoryEntry, SemanticRecordObjectRef, SemanticRecordPort, SemanticRecordValue, SemanticRecordWindowVersion,
  SemanticRecordWriteFailure, SemanticRecordWriteOptions, SemanticRecordWriteReceipt, SemanticRecordWriteResult,
} from '../semanticRecords.ts';
import { sortedRecords, findRecords, groupRecords, locateRecord, recordWindow } from './semanticRecordWindows.ts';

import { relationTargets, selectedRows, valueAt } from './semanticRecordSelection.ts';

export interface SemanticRecordTestRuntimeOptions {
  readonly projectId: string;
  /** 都是当前项目的文档，只有声明容器能力的活动文档能接收新记录。 */
  readonly documents: readonly { readonly id: string; readonly name?: string; readonly revision: number; readonly inTrash: boolean; readonly container: boolean; readonly ownsRecordTag?: true }[];
  readonly tags?: readonly TestFieldTag[];
  readonly runId?: string;
  /** 仅供测试宿主绑定当前调用，与插件写入参数分开。 */
  readonly caller?: () => SemanticRecordCaller & { readonly toolCallId?: string };
  readonly assetOriginalNames?: ReadonlyMap<string,string>;
  readonly assetIds?: readonly string[];
  readonly agentIds?: readonly string[];
  /** 测试宿主提供实时目录，以便同一端口反映插件启停。 */
  readonly agentDirectory?: () => readonly ProjectAgentEntry[];
  /** 测试可预置带系统列的历史行。 */
  readonly records?: readonly SemanticRecord[];
}

interface State {
  sequences: Map<string,{containerId:string; last:number}>;
  revoked: Set<string>;
  writtenAt: Map<string,number>;
  rows: Map<string, SemanticRecord>;
  sources: Map<string, ReadonlyMap<string, SemanticRecordCellSource>>;
  versions: Map<string, SemanticRecordWindowVersion>;
  /** 每行的改动记录，旧的在前；条目编号全表递增，模拟宿主账本的翻页游标。 */
  history: Map<string, readonly SemanticRecordHistoryEntry[]>;
}
interface Request {
  command: 'write' | 'batch';
  changes: readonly SemanticRecordChange[];
  assertions: readonly SemanticRecordAssertion[];
}

/** 空集合随清空值一起省略；显式的 false 和 0 都必须保存。 */
function storedValue(value: SemanticRecordValue | null): SemanticRecordValue | undefined {
  if (value === null || value === '') return undefined;
  if (typeof value !== 'object') return value;
  if (!('kind' in value)) return value.length ? value : undefined;
  if (value.kind === 'relation' && !value.targets.length) return undefined;
  if (value.kind === 'assets' && !value.assetIds.length) return undefined;
  return value;
}

interface RecordTestRuntime extends SemanticRecordPort {
  listProjectAssetOriginalNames(projectId: string, ids: readonly string[]): Readonly<Record<string,string>>;
  listProjectAgents(projectId: string): readonly ProjectAgentEntry[];
  withUserClaimRevocation<T>(target: RecordClaimRevocationTarget, handler: (event: unknown) => T): Promise<T>;
  fields(tagId: string): SemanticFieldPort;
  duplicateDocument(source: string): { documentId: string; fieldIds: Readonly<Record<string,string>> };
}
export function createSemanticRecordTestRuntime(options: SemanticRecordTestRuntimeOptions): RecordTestRuntime {
  const documents = new Map(options.documents.map(doc => [doc.id, structuredClone(doc)]));
  const assets = new Set(options.assetIds);
  const legacyAgents = (options.agentIds ?? []).map(id => ({id, displayName:id, assignable:true}));
  const agents = options.agentDirectory ?? (() => legacyAgents);
  const projectId = options.projectId;
  const caller: NonNullable<SemanticRecordTestRuntimeOptions['caller']> = options.caller ?? (() => ({
    kind: options.runId ? 'run' : 'user', runId: options.runId ?? null, conversationId: null, agentId: null,
  }));
  function defaultSource(): SemanticRecordCellSource {
    const { runId, toolCallId } = caller();
    return runId ? {kind:'run', runId, ...(toolCallId ? {toolCallId} : {})} : {kind:'user'};
  }
  const receipts = new Map<string, { request: Request; result: SemanticRecordBatchResult }>();
  let state: State = {
    sequences:new Map(), revoked: new Set(), writtenAt: new Map(),
    rows: new Map(options.records?.map(row => [row.id, structuredClone(row)])), sources: new Map(), versions: new Map(),
    history: new Map(),
  };
  let nextEntryId = 1;
  /** 容器的系统列。软删除的列仍保留登记，所以不从活动字段反查。 */
  const systemFields = new Map<string,{containerId:string; kind:SemanticGeneratedKind}>();
  function changedCells(before: Readonly<Record<string, SemanticRecordValue>>, after: Readonly<Record<string, SemanticRecordValue>>) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(field => !systemFields.has(field) && !isDeepStrictEqual(before[field], after[field]));
  }
  function systemStamp(containerId: string, created: boolean, stamp: SemanticRecordStamp = {at:Date.now(), by:currentEditor()}) {
    return Object.fromEntries([...systemFields].flatMap(([id,field]) =>
      field.containerId === containerId && field.kind !== 'sequence' && (created || field.kind !== 'created_time')
        ? [[id, stampValue(field.kind, stamp)]] : []));
  }
  function currentEditor(): SemanticRecordStamp['by'] {
    const { kind, agentId } = caller();
    return { kind, agentId, rootAgentId: agentId };
  }
  function initializeGenerated(containerId: string, fieldId: string, kind: SemanticGeneratedKind, order: 'created' | 'position') {
    systemFields.set(fieldId,{containerId,kind});
    const existing = [...state.rows.values()].filter(row => row.containerId === containerId);
    if (order === 'position') existing.sort((a,b) => a.positionKey < b.positionKey ? -1 : a.positionKey > b.positionKey ? 1 : a.id.localeCompare(b.id));
    if (kind === 'sequence') state.sequences.set(fieldId,{containerId,last:existing.length});
    for (const [index,row] of existing.entries()) {
      const entries = state.history.get(row.id) ?? [];
      const entry = kind === 'created_time' ? entries.find(item => item.action === 'create')
        : [...entries].reverse().find(item => item.action === 'create' || item.fieldIds.length > 0);
      const value = kind === 'sequence' ? index+1 : stampValue(kind, {
        at: entry?.at ?? Date.now(), by: entry?.actor ?? {kind:'user',agentId:null,rootAgentId:null},
      });
      state.rows.set(row.id,{...row,values:{...row.values,[fieldId]:value},revision:row.revision+1});
      advance(state,containerId,'dataRevision');
    }
  }
  function logHistory(store: State, id: string, action: SemanticRecordHistoryEntry['action'],
    before: Readonly<Record<string, SemanticRecordValue>>, after: Readonly<Record<string, SemanticRecordValue>>) {
    const { kind, conversationId, agentId } = caller();
    const fieldIds = changedCells(before, after);
    const entry: SemanticRecordHistoryEntry = {
      entryId: nextEntryId++, at: Date.now(), action,
      actor: { kind, conversationId, agentId, rootAgentId: agentId, externalExecutor: null, pluginId: null },
      fieldIds,
      changes: fieldIds.map(fieldId => ({
        fieldId, before: structuredClone(before[fieldId] ?? null), after: structuredClone(after[fieldId] ?? null),
      })),
    };
    store.history.set(id, [...(store.history.get(id) ?? []), entry]);
  }

  const interaction = createRecordClaimInteraction(new AsyncLocalStorage<RevocationRequest>());
  const listeners = new Set<{ container: string | null; receive(event: SemanticRecordNotification): void }>();
  function notify(facts: RecordNotificationFact[], definitionChanged = false) {
    for (const subscription of listeners) {
      const event = recordNotification(projectId, subscription.container, definitionChanged, facts);
      if (event) queueMicrotask(() => {
        if (!listeners.has(subscription)) return;
        try { void Promise.resolve(subscription.receive(event)).catch(() => undefined); } catch { /* 插件的展示故障不影响已提交内容或其他订阅。 */ }
      });
    }
  }
  const ownedTags = new Map(options.documents.filter(doc => doc.container && doc.ownsRecordTag).map(doc => [doc.id, randomUUID()]));
  const tags = [...options.tags ?? [], ...Array.from(ownedTags, ([containerId, id]) => ({id, containerIds:[containerId]}))];
  const fields = createInMemorySemanticFields(tags, ownedTags.values(), {
    initializeGenerated,
    changed: cells => notify(cells.flatMap(({id}) => {
      const row = state.rows.get(id);
      return row ? [{projectId, containerId: row.containerId, rowId: id}] : [];
    }), true),
    read: () => state.rows.values(), visible: row => activeContainer(row.containerId),
    apply(fieldId, cells) {
      for (const cell of cells) {
        const row = state.rows.get(cell.id);
        if (!row) continue;
        const values = { ...row.values };
        if (cell.after === undefined) delete values[fieldId];
        else values[fieldId] = structuredClone(cell.after);
        state.rows.set(row.id, { ...row, values, revision: row.revision + 1 });
        advance(state, row.containerId, 'dataRevision');
      }
    },
  }, {kind: options.runId === undefined ? 'user' : 'run', conversationId:null, agentId:null, rootAgentId:null});
  function project(row: SemanticRecord): SemanticRecord {
    return { ...row, values: Object.fromEntries(Object.entries(row.values).filter(([id]) => fields.available(id, row.containerId))) };
  }
  const schema = { available: fields.available,
    targetActive: (target: SemanticRecordObjectRef,id:string) => targetState(target,id) === 'active',
    label(target:SemanticRecordObjectRef, display?:string) {
      if (target.kind === 'document') return documents.get(target.id)?.name ?? null;
      const row = state.rows.get(target.id);
      if (row) for (const id of fields.textFields(row.containerId)) {
        const value = row.values[id];
        if ((!display || display === id) && typeof value === 'string' && value.length) return value;
      }
      return null;
    }, field(id: string,inferred:SemanticValueType='text'): RecordQueryField {
    const field = fields.property(id);
    if (field) return field;
    // 早期无定义夹具允许直接写字段 ID；仅在这种夹具中从实际存储值识别基础类型。
    if (!tags.length) for (const row of state.rows.values()) {
      const value = valueAt(row,id);
      if (typeof value === 'string') return {valueType:'text',options:[]};
      if (typeof value === 'number') return {valueType:'number',options:[]};
      if (typeof value === 'boolean') return {valueType:'checkbox',options:[]};
      if (typeof value === 'object' && 'kind' in value && value.kind === 'relation') return {valueType:'object_refs',options:[]};
    }
    if (!tags.length) return {valueType:inferred,options:[]};
    return invalidRecordQuery('没有该字段的活动定义');
  }};
  function queryResult<T>(run: () => T) {
    try { return run(); } catch (error) {
      if (error instanceof SemanticLayerError && error.code === 'invalid_query') return {kind:'invalid_query'} as const;
      throw error;
    }
  }
  function activeContainer(id: string): boolean {
    const doc = documents.get(id);
    return doc?.container === true && !doc.inTrash;
  }
  function availableRows(store: State): SemanticRecord[] {
    return Array.from(store.rows.values()).filter(row => activeContainer(row.containerId)).map(project);
  }
  function record(store: State, id: string): SemanticRecord | undefined {
    const row = store.rows.get(id);
    return row && activeContainer(row.containerId) ? row : undefined;
  }
  function lookup(store: State, ref: SemanticRecordObjectRef) {
    return ref.kind === 'document' ? documents.get(ref.id) : record(store, ref.id);
  }
  function targetState(ref: SemanticRecordObjectRef, fieldId: string) {
    if (ref.kind === 'record') {
      const row = state.rows.get(ref.id);
      // 容器进回收站时仍拥有记录，保留下来的边不能误报为悬空。
      if (row && documents.get(row.containerId)?.inTrash) return 'in_trash';
    }
    const object = lookup(state, ref);
    if (!object) return 'dangling';
    if (object.inTrash) return 'in_trash';
    const tag = fields.targetTag(fieldId);
    return tag && !('containerId' in object && fields.hasTag(tag,object.containerId)) ? 'tag_mismatch' : 'active';
  }
  function version(store: State, containerId: string): SemanticRecordWindowVersion {
    return { dataRevision: 0, orderRevision: 0, ...store.versions.get(containerId), definitionRevision: fields.revision() };
  }
  function stampWrite(store: State, container: string) {
    store.writtenAt.set(container,Math.max(store.writtenAt.get(container) ?? 0,Date.now()));
  }
  function advance(store: State, containerId: string, key: 'dataRevision' | 'orderRevision'): void {
    const previous = version(store, containerId);
    stampWrite(store,containerId);
    store.versions.set(containerId, { ...previous, [key]: previous[key] + 1 });
  }

  function validateValue(store: State, fieldId: string, value: SemanticRecordValue | null): SemanticRecordWriteFailure | null {
    const invalid = { kind: 'invalid_cell', fieldId } as const;
    if (typeof value === 'number' && !Number.isFinite(value)) return invalid;
    if (!value || typeof value !== 'object' || !('kind' in value)) return null;
    switch (value.kind) {
      case 'relation': {
        const seen = new Set<string>();
        for (const target of value.targets) {
          const object = lookup(store, target);
          const tag = fields.targetTag(fieldId);
          if (!object || object.inTrash || (tag && !('containerId' in object && fields.hasTag(tag,object.containerId)))) return { kind: 'target_unavailable', fieldId, target };
          const key = JSON.stringify([target.kind, target.id]);
          if (seen.has(key)) return invalid;
          seen.add(key);
        }
        return null;
      }
      case 'assets':
        return value.assetIds.every(id => assets.has(id)) && new Set(value.assetIds).size === value.assetIds.length
          && (value.selectedAssetId === null || value.assetIds.includes(value.selectedAssetId)) ? null : invalid;
      case 'actor': {
        const actor = value.actor;
        return actor.kind !== 'agent' || agents().some(entry => entry.id === actor.id && entry.assignable) ? null : invalid;
      }
      case 'files': return null; // 地址格式由共享的字段规整入口校验。
      case 'schedule': return value.nextAt === null || Number.isSafeInteger(value.nextAt) ? null : invalid;
    }
  }

  function applyCells(store: State, row: SemanticRecord,
    change: Extract<SemanticRecordChange, { kind: 'create' | 'set' }>, revoke = false): SemanticRecordWriteResult {
    const values = new Map(Object.entries(row.values));
    const sources = new Map(store.sources.get(row.id));
    let changed = revoke || change.kind === 'create';
    for (const [fieldId, cell] of Object.entries(change.cells)) {
      if (fields.property(fieldId)?.generated || fieldId === 'claimedByConversationId' || fieldId === 'lastActivityAt') {
        return { kind: 'readonly_system_field', fieldId };
      }
      const failure = validateValue(store, fieldId, cell.value);
      if (failure) return failure;
      if (cell.source !== undefined && !SemanticRecordGeneratedSourceSchema.safeParse(cell.source).success) return {kind:'invalid_cell', fieldId};
      const source = cell.source ?? defaultSource();
      if (Buffer.byteLength(JSON.stringify(source)) > 4096) return { kind: 'source_too_large', fieldId };
      if (!fields.available(fieldId, row.containerId)) return { kind: 'invalid_cell', fieldId };
      let value: SemanticRecordValue | undefined;
      try {
        value = storedValue(fields.normalize(fieldId, cell.value) ?? null);
      } catch (error) {
        if (error instanceof SemanticLayerError && error.code === 'invalid_value') return { kind: 'invalid_cell', fieldId };
        throw error;
      }
      if (!isDeepStrictEqual(values.get(fieldId), value)) changed = true;
      if (value === undefined) values.delete(fieldId);
      else values.set(fieldId, structuredClone(value));
      sources.set(fieldId, { ...structuredClone(source), writtenAt: Date.now() });
    }
    if (change.kind === 'create') {
      for (const [id, sequence] of store.sequences) if (sequence.containerId === row.containerId) {
        const last = sequence.last+1;
        store.sequences.set(id,{containerId:row.containerId,last});
        values.set(id,last);
      }
    }
    if (change.kind === 'create' || changedCells(row.values, Object.fromEntries(values)).length)
      for (const [id,value] of Object.entries(systemStamp(row.containerId,change.kind === 'create'))) values.set(id,value);
    const updated = { ...row, ...(revoke ? { claimedByConversationId: null, lastActivityAt: null } : {}), values: Object.fromEntries(values), revision: row.revision + Number(changed) };
    store.rows.set(row.id, updated);
    if (changed) logHistory(store, row.id, change.kind === 'create' ? 'create' : revoke ? 'revoke_claim' : 'set_props', row.values, updated.values);
    store.sources.set(row.id, sources);
    if (changed) advance(store, row.containerId, 'dataRevision');
    return { kind: 'written', receipt: { id: row.id, revision: updated.revision } };
  }

  function revokedFailure(store: State, change: SemanticRecordChange) {
    const conversation = caller().conversationId;
    if (change.kind === 'create' || !conversation || !store.revoked.has(JSON.stringify([change.id, conversation]))) return null;
    const row = record(store, change.id);
    if (!row || (change.kind === 'claim' && change.expectedRevision === row.revision)) return null;
    return { kind: 'claim_revoked', id: row.id, currentRevision: row.revision } as const;
  }
  function apply(store: State, change: SemanticRecordChange, revoke: boolean): SemanticRecordWriteResult {
    if (change.kind === 'create') {
      if (!activeContainer(change.containerId)) return { kind: 'container_unavailable', containerId: change.containerId };
      if (!change.positionKey.length) return { kind: 'invalid_position' };
      return applyCells(store, { id: randomUUID(), containerId: change.containerId, positionKey: change.positionKey,
        revision: 0, inTrash: false, claimedByConversationId: null, lastActivityAt: null, values: {} }, change);
    }
    const row = store.rows.get(change.id);
    const container = row && documents.get(row.containerId);
    if (!row || !container?.container) return { kind: 'record_unavailable', id: change.id };
    if (container.inTrash) return { kind: 'container_unavailable', containerId: row.containerId };
    const revoked = revokedFailure(store, change);
    if (revoked) return revoked;
    if (change.kind === 'claim' || change.kind === 'release') {
      if (row.inTrash) return {kind:'record_unavailable', id:row.id};
      const failure = recordClaimFailure(row.id,row.revision,row.claimedByConversationId,caller().conversationId);
      if (failure) return failure;
    }
    if (row.revision !== change.expectedRevision) return { kind: 'revision_conflict', id: row.id, currentRevision: row.revision };
    if (row.inTrash && (change.kind === 'set' || change.kind === 'move')) return { kind: 'record_unavailable', id: row.id };
    if (change.kind === 'set') {
      if (revoke) {
        if (!row.claimedByConversationId) return { kind: 'not_claimed', id: row.id, currentRevision: row.revision };
        store.revoked.add(JSON.stringify([row.id, row.claimedByConversationId]));
      }
      return applyCells(store, row, change, revoke);
    }
    if (change.kind === 'claim' || change.kind === 'release') {
      const owner = change.kind === 'claim' ? caller().conversationId : null;
      if (owner !== row.claimedByConversationId) {
        if (owner) store.revoked.delete(JSON.stringify([row.id, owner]));
        const revision = row.revision + 1;
        store.rows.set(row.id, {...row, revision, claimedByConversationId:owner, lastActivityAt:owner ? Date.now() : null});
        advance(store,row.containerId,'dataRevision');
        return {kind:'written', receipt:{id:row.id,revision}};
      }
    } else if (change.kind === 'move') {
      if (!change.positionKey.length) return { kind: 'invalid_position' };
      if (row.positionKey !== change.positionKey) {
        store.rows.set(row.id, { ...row, positionKey: change.positionKey });
        advance(store, row.containerId, 'orderRevision');
      }
    } else if (row.inTrash !== (change.kind === 'trash')) {
      const revision = row.revision + 1;
      store.rows.set(row.id, { ...row, inTrash: change.kind === 'trash', revision });
      logHistory(store, row.id, change.kind, row.values, row.values);
      advance(store, row.containerId, 'dataRevision');
      return { kind: 'written', receipt: { id: row.id, revision } };
    }
    return { kind: 'written', receipt: { id: row.id, revision: row.revision } };
  }

  function assertionFailure(assertions: readonly SemanticRecordAssertion[]): SemanticRecordWriteFailure | null {
    for (const [assertionIndex, assertion] of assertions.entries()) {
      if (assertion.kind === 'object_revision') {
        const object = lookup(state, assertion.object);
        const actual = object && !object.inTrash ? object.revision : null;
        if (actual !== assertion.expectedRevision) return { kind: 'assertion_failed', assertionIndex, actual };
      } else {
        const count = queryResult(() => selectedRows(availableRows(state), assertion.query,schema).length);
        const actual = typeof count === 'number' && (assertion.query.containerId === undefined || activeContainer(assertion.query.containerId)) ? count : null;
        if (actual !== assertion.expectedCount) return { kind: 'assertion_failed', assertionIndex, actual };
      }
    }
    return null;
  }

  function touch(store: State, row: SemanticRecord, at: number): SemanticRecord {
    if (row.inTrash || !recordActivityDue(row.claimedByConversationId,row.lastActivityAt,caller().conversationId,at)) return row;
    const updated = {...row,lastActivityAt:at};
    store.rows.set(row.id,updated);
    return updated;
  }

  function transact({ changes, assertions }: Request, revoke = false): SemanticRecordBatchResult {
    if (!changes.length || changes.length > 500) return { kind: 'rejected', changeIndex: null, failure: { kind: 'invalid_batch_size' } };
    const failure = assertionFailure(assertions);
    if (failure) {
      for (const [changeIndex, change] of changes.entries()) {
        const revoked = revokedFailure(state, change);
        if (revoked) return { kind: 'rejected', changeIndex, failure: revoked };
      }
      return { kind: 'rejected', changeIndex: null, failure };
    }
    // 行、来源和水位都只替换、从不原地改。最后一起发布，前面成功的项才不会从失败批次漏出。
    const draft = { sequences:new Map(state.sequences), revoked:new Set(state.revoked), writtenAt:new Map(state.writtenAt), rows: new Map(state.rows), sources: new Map(state.sources), versions: new Map(state.versions), history: new Map(state.history) };
    const written: SemanticRecordWriteReceipt[] = [];
    const facts: RecordNotificationFact[] = [];
    for (const [changeIndex, change] of changes.entries()) {
      const before = change.kind === 'create' ? undefined : draft.rows.get(change.id);
      const sources = before && draft.sources.get(before.id);
      const result = apply(draft, change, revoke);
      if (result.kind !== 'written') return { kind: 'rejected', changeIndex, failure: result };
      const saved = draft.rows.get(result.receipt.id);
      const after = saved && touch(draft,saved,Date.now());
      if (after && (before?.revision !== after.revision || before.lastActivityAt !== after.lastActivityAt || before.positionKey !== after.positionKey || !isDeepStrictEqual(sources ?? new Map(), draft.sources.get(after.id) ?? new Map()))) {
        facts.push({projectId, containerId: after.containerId, rowId: change.kind === 'move' || change.kind === 'trash' || change.kind === 'restore' ? null : after.id});
        stampWrite(draft,after.containerId);
      }
      written.push(result.receipt);
    }
    state = draft;
    notify(facts);
    return { kind: 'written', receipts: written };
  }

  function execute(command: Request['command'], changes: Request['changes'], options: SemanticRecordWriteOptions = {}): SemanticRecordBatchResult {
    const request = { command, changes, assertions: options.assertions ?? [] };
    if (options.idempotencyKey === undefined) return transact(request);
    const actor = caller();
    const key = JSON.stringify([actor.kind,actor.runId,options.idempotencyKey]);
    // 在重验版本之前认出重放，才能在行已被别人修改时仍然交付原回执。
    const previous = receipts.get(key);
    if (previous) {
      if (isDeepStrictEqual(previous.request, request)) return structuredClone(previous.result);
      return { kind: 'rejected', changeIndex: null, failure: { kind: 'idempotency_conflict' } };
    }
    const result = transact(request);
    receipts.set(key, structuredClone({ request, result }));
    return result;
  }

  return {
    duplicateField({containerId, tagId, fieldId, name, allowSimilar}) {
      if (!activeContainer(containerId)) throw new SemanticLayerError('object_not_found', '记录容器不可用');
      const definitions = fields.port(tagId);
      const field = definitions.list().find(item => item.id === fieldId);
      if (!field || !fields.hasTag(tagId,containerId)) throw new SemanticLayerError('field_not_available', '字段不在容器的活动标签中');
      fields.assertName(name, fieldId, tagId, allowSimilar);
      const rows = [...state.rows.values()].filter(row => row.containerId === containerId && !row.inTrash && row.values[fieldId] !== undefined);
      const conversation = caller().conversationId;
      if (!field.generated && conversation && rows.some(row => state.revoked.has(JSON.stringify([row.id,conversation]))))
        throw new SemanticLayerError('claim_revoked', '该对话对记录的领取已被用户收回');
      const dest = definitions.create({name, valueType: field.valueType, targetTagId: field.targetTagId,
        options: field.options.map(({name, color, category}) => ({name, color, category})), allowSimilar:true});
      if (field.generated) {
        fields.markGenerated(dest.id,field.generated);
        initializeGenerated(containerId,dest.id,field.generated,'position');
        return dest.id;
      }
      const copy = duplicateFieldValue(field,dest);
      const writtenAt = Date.now();
      const stamp = systemStamp(containerId,false,{at:writtenAt,by:currentEditor()});
      for (const row of rows) {
        const values = {...row.values,...stamp,[dest.id]:structuredClone(copy(row.values[fieldId]))};
        logHistory(state,row.id,'set_props',row.values,values);
        state.rows.set(row.id, {...row, values,revision:row.revision+1,
          lastActivityAt: recordActivityDue(row.claimedByConversationId,row.lastActivityAt,conversation,writtenAt) ? writtenAt : row.lastActivityAt});
        state.sources.set(row.id,new Map(state.sources.get(row.id)).set(dest.id,{...defaultSource(),writtenAt}));
        advance(state,containerId,'dataRevision');
      }
      return dest.id;
    },
    duplicateDocument(source) {
      const tag = ownedTags.get(source);
      const doc = documents.get(source);
      if (!doc || doc.inTrash || !tag) throw new Error('来源文档没有活动专属标签');
      const documentId = randomUUID(), newTag = randomUUID();
      const originals = sortedRecords(availableRows(state), {containerId:source,sort:{kind:'manual'}}, schema);
      // 相同位置键以 ID 兜底；按源行顺序分配已排序的新 ID 可保留并列行的顺序。
      const fresh = originals.map(() => randomUUID()).sort();
      const ids = new Map(originals.map((row,index) => [row.id,fresh[index]]));
      documents.set(documentId,{...doc,id:documentId});
      ownedTags.set(documentId,newTag);
      const columns = fields.copyTag(tag,newTag,documentId,source);
      for (const [field,copy] of columns) {
        const system = systemFields.get(field);
        if (system?.containerId === source) systemFields.set(copy,{...system,containerId:documentId});
        const sequence = state.sequences.get(field);
        if (sequence?.containerId === source) state.sequences.set(copy,{containerId:documentId,last:sequence.last});
      }
      const stamp = systemStamp(documentId,true);
      for (const [index,row] of originals.entries()) {
        const id = fresh[index];
        const values = Object.fromEntries(Object.entries(row.values).flatMap(([field,value]) => {
          const column = columns.get(field);
          return column ? [[column,copyRecordValue(value,source,documentId,ids)]] : [];
        }));
        state.rows.set(id,{...row,containerId:documentId,id,revision:1,claimedByConversationId:null,lastActivityAt:null,values:{...structuredClone(values),...stamp}});
        const sources = new Map<string,SemanticRecordCellSource>();
        for (const [field,source] of state.sources.get(row.id) ?? []) {
          const column = columns.get(field);
          if (column) sources.set(column,structuredClone(source));
        }
        state.sources.set(id,sources);
        advance(state,documentId,'dataRevision');
      }
      notify(originals.length ? [{projectId,containerId:documentId,rowId:null}] : [],true);
      return {documentId,fieldIds:Object.fromEntries(columns)};
    },
    fields: fields.port,
    listProjectAssetOriginalNames(project,ids) {
      if (project !== projectId) throw new Error('项目不存在');
      return Object.fromEntries([...new Set(ids)].flatMap(id => {
        const name = options.assetOriginalNames?.get(id);
        return name && assets.has(id) ? [[id,name]] : [];
      }));
    },
    listProjectAgents(id) {
      if (id !== projectId) throw new Error('项目不存在');
      return agents().map(({id,displayName,assignable}) => ({id,displayName,assignable}));
    },
    readLastWrittenAt(ids, by = 'container') {
      const owners = by === 'owned_tag' ? new Map(Array.from(ownedTags,([container,tag]) => [String(tag),container])) : null;
      return Object.fromEntries([...new Set(ids)].flatMap(id => {
        const container = owners ? owners.get(id) : id;
        return container && activeContainer(container) ? [[id,state.writtenAt.get(container) ?? null]] : [];
      }));
    },
    readCaller() {
      const { kind, conversationId, runId, agentId } = caller();
      return {kind,conversationId,runId,agentId};
    },
    readOwnedTagId: container => activeContainer(container) ? ownedTags.get(container) ?? null : null,
    subscribe(container, receive) {
      const subscription = {container, receive};
      listeners.add(subscription);
      return () => { listeners.delete(subscription); };
    },
    read(id) {
      const row = record(state, id);
      return row ? structuredClone(project(row)) : null;
    },
    readRows(container, ids, fieldIds) {
      return ids.flatMap(id => {
        const row = record(state, id);
        if (!row || row.inTrash || row.containerId !== container) return [];
        const value = project(row);
        return [structuredClone({
          ...value, values: Object.fromEntries(Object.entries(value.values).filter(([field]) => fieldIds.includes(field))),
        })];
      });
    },
    readWindow(request) {
      if (!activeContainer(request.query.containerId)) return {kind:'invalid_query'};
      return queryResult(() => recordWindow(availableRows(state),projectId,schema,version(state,request.query.containerId),request));
    },
    count(query) { return { total: selectedRows(availableRows(state), query,schema).length, version: { ...version(state, query.containerId) } }; },
    locate(query, index) { return activeContainer(query.containerId) ? queryResult(() => locateRecord(availableRows(state),projectId,schema,query,version(state,query.containerId),index)) : {kind:'invalid_query'}; },
    locateRow(query, id, rank) {
      if (!activeContainer(query.containerId)) return {kind:'invalid_query'};
      return queryResult(() => {
        const index = sortedRecords(availableRows(state), query, schema).findIndex(row => row.id === id);
        const mark = version(state, query.containerId);
        return { ...locateRecord(availableRows(state),projectId,schema,query,mark,index < 0 ? Number.MAX_SAFE_INTEGER : index),
          index: rank && index >= 0 ? index : undefined };
      });
    },
    orderRowIds(query, ids) {
      const pending = new Set(ids);
      return sortedRecords(availableRows(state), query, schema).map(row => row.id).filter(id => pending.has(id));
    },
    readCellSources(container, ids, fields) {
      const result = new Map<string, ReadonlyMap<string, SemanticRecordCellSource>>();
      for (const id of ids) {
        if (record(state, id)?.containerId !== container) continue;
        result.set(id, new Map(fields.flatMap(field => {
          const source = state.sources.get(id)?.get(field);
          return source ? [[field, structuredClone(source)]] : [];
        })));
      }
      return result;
    },
    find(query,search) { if (!activeContainer(query.containerId)) invalidRecordQuery('容器不可用');
      return {indices:findRecords(availableRows(state),schema,query,search),version:version(state,query.containerId)}; },
    groups(query,id,displayField) { if (!activeContainer(query.containerId)) invalidRecordQuery('容器不可用');
      return {groups:groupRecords(availableRows(state),schema,query,id,displayField),version:version(state,query.containerId)}; },
    readTargets(id, fieldId) {
      const row = record(state, id);
      if (!row) return [];
      return relationTargets(valueAt(row, fieldId)).map(target => ({ target: { ...target }, state: targetState(target, fieldId) }));
    },
    readBacklinks(target) {
      if (!lookup(state, target)) return [];
      return selectedRows(availableRows(state), {},schema).flatMap(row => Object.entries(row.values)
        .filter(([, value]) => relationTargets(value).some(ref => ref.kind === target.kind && ref.id === target.id))
        .map(([fieldId]) => ({ id: row.id, fieldId })));
    },
    readHistory(id, page) {
      if (!record(state, id)) return { entries: [], nextBefore: null };
      const all = [...(state.history.get(id) ?? [])].reverse()
        .filter(entry => page.before === undefined || entry.entryId < page.before);
      const entries = all.slice(0, page.limit);
      return { entries: structuredClone(entries), nextBefore: all.length > page.limit ? entries[entries.length - 1].entryId : null };
    },
    readValuesChangedAt(ids, fieldId, lastActor) {
      return new Map(ids.flatMap(id => {
        const last = record(state, id) ? [...(state.history.get(id) ?? [])].reverse().find(entry =>
          fieldId === undefined ? entry.fieldIds.length > 0 : entry.fieldIds.includes(fieldId)) : undefined;
        return last && (!lastActor || last.actor.kind === lastActor) ? [[id, last.at] as const] : [];
      }));
    },
    readCellSource(id, fieldId) {
      const row = record(state,id);
      if (!row) return null;
      return structuredClone(state.sources.get(id)?.get(fieldId) ?? null);
    },
    withUserClaimRevocation(target, handler) {
      const event = {};
      return interaction.dispatch(event, target, new AbortController().signal, async () => handler(event));
    },
    revokeClaim(event, { id, expectedRevision, cells, notice, stopActiveRun, summary }) {
      if (caller().kind !== 'user' || !interaction.consume(event, { projectId, id, expectedRevision, notice, stopActiveRun }))
        return { kind: 'user_interface_required' };
      HostNotificationSummarySchema.parse(summary);
      const result = transact({ command: 'write', changes: [{ kind: 'set', id, expectedRevision, cells }], assertions: [] }, true);
      return result.kind === 'written' ? { kind: 'written', receipt: result.receipts[0] } : result.failure;
    },
    write(change, options) {
      const result = execute('write', [change], options);
      return result.kind === 'written' ? { kind: 'written', receipt: result.receipts[0] } : result.failure;
    },
    writeBatch(changes, options) { return execute('batch', changes, options); },
  };
}
