import { allocateRecordNumbers, initializeRecordSequence } from './records/recordSequences';
import { propertyNamePeers } from './propertyNamePeers';
import { isDocumentRecordTag } from './records/documentRecordTags';
import { assertDistinctFieldNames } from '../../functions/assertDistinctFieldNames';
import { findWorkspaceDefinition } from '../../functions/findWorkspaceDefinition';
import {storeCellSource} from './records/recordCellSources';
import {recordCaller} from '../../features/records/functions/recordRequestIdentity';
import { callingConversation, createRecordActivity } from './records/recordActivity';
import { createRoleBindings, fieldMetadata, registerOptionCreators } from './fieldMetadata';
import { createRecordReferences, type SemanticReferenceAccess } from './records/recordReferences';
import { validateRelationTag } from '@app/schemas/semantic-field-values';
import { readSemanticValueRows, readSemanticValues } from './records/referenceValues';
import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

import { createSqliteActionLedger, currentActionActor, type ActionLedgerAction, type RecordLedgerAction } from '../../../action-ledger';
import {
  SEMANTIC_VALUE_TYPES,
  SemanticLayerError,
  type DefineSemanticPropertyInput,
  type DefineSemanticTagInput,
  type SemanticCreator,
  type SemanticDocumentPort,
  type SemanticObjectField,
  type SemanticObjectKind,
  type SemanticObjectRef,
  type SemanticObjectState,
  type SemanticObjectWrite,
  type SemanticPropertyDefinition,
  type SemanticTagDefinition,
  type SemanticTagField,
  type SemanticValue,
} from '../../definitions/semanticLayer';
import {
  assertNewSemanticName,
  cleanNewSemanticPropertyName,
  findAvailableSemanticPropertyName,
  findSimilarSemanticNames,
  cleanSemanticName,
  semanticNameKey,
  editSemanticOptions,
  normalizeSemanticValue,
  conformSemanticValue,
} from '@app/schemas/semantic-field-values';
import {
  createSemanticActorReader, KEPT_SEMANTIC_VERSIONS, recordSemanticObjectVersion, semanticObjectColumns,
} from './semanticObjectStorage';
import { createSqliteSemanticSchemaChanges } from './sqliteSemanticSchemaChanges';

interface PropertyRow {
  readonly local_name: number;
  readonly id: string;
  readonly name: string;
  readonly value_type: string;
  readonly options_json: string;
  readonly owner_plugin_id: string | null;
  readonly created_at: number;
}
interface TagRow {
  readonly id: string;
  readonly name: string;
  readonly created_at: number;
  readonly created_by_kind: string | null;
  readonly created_conversation_id: string | null;
  readonly created_agent_id: string | null;
  readonly created_root_agent_id: string | null;
}
const CREATOR_KINDS = ['user', 'run', 'subrun', 'plugin', 'external'] as const;

function toCreator(row: TagRow): SemanticCreator | undefined {
  const kind = CREATOR_KINDS.find(candidate => candidate === row.created_by_kind);
  return kind
    ? { kind, conversationId: row.created_conversation_id, agentId: row.created_agent_id, rootAgentId: row.created_root_agent_id }
    : undefined;
}
interface TagFieldRow { readonly tag_id: string; readonly property_id: string; readonly default_json: string | null }
interface ValueRow { readonly revision: number; readonly property_values: string }

type Values = Record<string, SemanticValue>;

interface ObjectDraft {
  readonly claimedBy?: string | null;
  readonly tagIds: readonly string[];
  readonly values: Values;
}

export interface SemanticLayerOptions {
  readonly references?: SemanticReferenceAccess;
  readonly acceptsRecords?: (nodeType:string) => boolean;
  readonly now?: () => number;
  readonly newId?: () => string;
}

function toProperty(row: PropertyRow): SemanticPropertyDefinition {
  const valueType = SEMANTIC_VALUE_TYPES.find(type => type === row.value_type);
  if (!valueType) throw new Error(`semantic_properties.value_type 不受支持：${row.value_type}`);
  return {
    id: row.id,
    name: row.name,
    ...(row.local_name ? {localName:true} : {}),
    valueType,
    options: JSON.parse(row.options_json) as SemanticPropertyDefinition['options'],
    ownerPluginId: row.owner_plugin_id,
    createdAt: row.created_at,
  };
}

function sameValues(left: Values, right: Values): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => JSON.stringify(left[key]) === JSON.stringify(right[key]));
}

/**
 * 语义层的 SQLite 实现。所有写入各自是一个事务；已在外层事务中调用时随外层提交或回滚。
 * 写对象时按期望版本比较，改动登记进行动账本（细账，部分为 `properties`）。
 */
export function createSqliteSemanticLayer(
  db: Database.Database,
  documents: SemanticDocumentPort,
  options: SemanticLayerOptions = {}
) {
  const activity = createRecordActivity(db);
  const references = createRecordReferences(db, documents, options.acceptsRecords);
  const bindings = createRoleBindings(db);
  const now = options.now ?? Date.now;
  const newId = options.newId ?? randomUUID;
  const readActor = createSemanticActorReader(db);
  // 账本在第一次需要记录时才建，不为每次对象写入重新准备语句。
  let ledger: ReturnType<typeof createSqliteActionLedger> | undefined;

  function creator(): SemanticCreator {
    const { kind, conversationId, agentId, rootAgentId } = readActor();
    return { kind, conversationId, agentId, rootAgentId };
  }

  const listPropertyRows = db.prepare<[], PropertyRow>(`
    SELECT id, name, name_key GLOB '@*' AS local_name, value_type, options_json, owner_plugin_id, created_at
    FROM semantic_properties WHERE deleted_at IS NULL ORDER BY name_key
  `);
  const listTagRows = db.prepare<[], TagRow>(
    `SELECT id, name, created_at, created_by_kind, created_conversation_id, created_agent_id, created_root_agent_id
     FROM semantic_tags WHERE deleted_at IS NULL ORDER BY name_key`
  );
  const listTagFieldRows = db.prepare<[], TagFieldRow>(`
    SELECT field.tag_id, field.property_id, field.default_json
    FROM semantic_tag_fields field
    JOIN semantic_properties property ON property.id = field.property_id AND property.deleted_at IS NULL
    ORDER BY field.tag_id, field.position
  `);
  const readValueRow = db.prepare<[string, string], ValueRow>(`
    SELECT revision, json(property_values) AS property_values
    FROM semantic_object_values WHERE object_kind = ? AND object_id = ?
  `);
  const readObjectTagIds = db.prepare<[string, string], { tag_id: string }>(`
    SELECT object_tag.tag_id FROM semantic_object_tags object_tag
    JOIN semantic_tags tag ON tag.id = object_tag.tag_id AND tag.deleted_at IS NULL
    WHERE object_tag.object_kind = ? AND object_tag.object_id = ?
    ORDER BY object_tag.created_at, object_tag.tag_id
  `);

  // 批写不会改定义。快照只在本次同步事务中有效，回滚或下一次写入从库重读。
  let definitions: {
    properties?: SemanticPropertyDefinition[];
    tags?: SemanticTagDefinition[];
    propertyById?: Map<string, SemanticPropertyDefinition>;
    tagById?: Map<string, SemanticTagDefinition>;
  } | undefined;
  function withRecordDefinitions<T>(run: () => T): T {
    if (definitions) return run();
    definitions = {};
    try {
      return run();
    } finally {
      definitions = undefined;
    }
  }
  function properties(): SemanticPropertyDefinition[] {
    if (definitions?.properties) return definitions.properties;
    const result = listPropertyRows.all().map(toProperty).map(fieldMetadata(db));
    if (definitions) definitions.properties = result;
    return result;
  }

  function tags(): SemanticTagDefinition[] {
    if (definitions?.tags) return definitions.tags;
    const fieldsByTag = new Map<string, SemanticTagField[]>();
    for (const row of listTagFieldRows.all()) {
      const fields = fieldsByTag.get(row.tag_id) ?? [];
      fields.push(row.default_json === null
        ? { propertyId: row.property_id }
        : { propertyId: row.property_id, defaultValue: JSON.parse(row.default_json) as SemanticValue });
      fieldsByTag.set(row.tag_id, fields);
    }
    const result = listTagRows.all().map(row => {
      const createdBy = toCreator(row);
      return {
        id: row.id, name: row.name, createdAt: row.created_at, fields: fieldsByTag.get(row.id) ?? [],
        ...(createdBy ? { createdBy } : {}),
      };
    });
    if (definitions) definitions.tags = result;
    return result;
  }

  function propertyById() {
    if (definitions?.propertyById) return definitions.propertyById;
    const result = new Map(properties().map(property => [property.id, property]));
    if (definitions) definitions.propertyById = result;
    return result;
  }

  function tagById() {
    if (definitions?.tagById) return definitions.tagById;
    const result = new Map(tags().map(tag => [tag.id, tag]));
    if (definitions) definitions.tagById = result;
    return result;
  }

  function resolveProperty(all: readonly SemanticPropertyDefinition[], idOrName: string): SemanticPropertyDefinition {
    const property = findWorkspaceDefinition(all, idOrName);
    if (!property) {
      throw new SemanticLayerError('unknown_property', `没有字段“${idOrName}”`, {
        available: all.map(candidate => candidate.name),
      });
    }
    return property;
  }

  function resolveTag(all: readonly SemanticTagDefinition[], idOrName: string): SemanticTagDefinition {
    const tag = all.find(candidate => candidate.id === idOrName) ??
      all.find(candidate => semanticNameKey(candidate.name) === safeKey(idOrName));
    if (!tag) {
      throw new SemanticLayerError('unknown_tag', `没有标签“${idOrName}”`, {
        available: all.map(candidate => candidate.name),
      });
    }
    return tag;
  }

  function normalizeFields(
    fields: readonly SemanticTagField[],
    all: readonly SemanticPropertyDefinition[]
  ): { readonly property: SemanticPropertyDefinition; readonly defaultValue: SemanticValue | undefined }[] {
    const seen = new Set<string>();
    return fields.map(field => {
      const property = resolveProperty(all, field.propertyId);
      if (seen.has(property.id)) {
        throw new SemanticLayerError('invalid_definition', `字段“${property.name}”重复`);
      }
      if (property.generated && field.defaultValue != null) throw new SemanticLayerError('invalid_definition', '自动编号字段不能设置默认值');
      seen.add(property.id);
      return { property, defaultValue: normalizeSemanticValue(property, field.defaultValue) };
    });
  }

  const insertTagField = db.prepare(
    'INSERT INTO semantic_tag_fields (tag_id, property_id, position, default_json) VALUES (?, ?, ?, ?)'
  );
  function writeTagFields(tagId: string, fields: ReturnType<typeof normalizeFields>): void {
    db.prepare('DELETE FROM semantic_tag_fields WHERE tag_id = ?').run(tagId);
    fields.forEach((field, position) => insertTagField.run(
      tagId, field.property.id, position,
      field.defaultValue === undefined ? null : JSON.stringify(field.defaultValue)
    ));
  }

  function readDraft(ref: SemanticObjectRef): ObjectDraft & { readonly revision: number } {
    const row = readValueRow.get(ref.kind, ref.id);
    return {
      revision: row?.revision ?? 0,
      values: row ? readSemanticValues(db, ref, row.property_values) : {},
      tagIds: readObjectTagIds.all(ref.kind, ref.id).map(item => item.tag_id),
    };
  }

  function project(ref: SemanticObjectRef, revision: number, draft: ObjectDraft): SemanticObjectState {
    const allTags = tagById();
    const allProperties = propertyById();
    const objectTags = draft.tagIds.flatMap(id => allTags.get(id) ?? []);
    const fields = new Map<string, SemanticObjectField>();
    for (const tag of objectTags) {
      for (const field of tag.fields) {
        const property = allProperties.get(field.propertyId);
        if (!property) continue;
        const existing = fields.get(property.id);
        fields.set(property.id, { property, tagIds: [...(existing?.tagIds ?? []), tag.id] });
      }
    }
    const values: Values = {};
    for (const id of fields.keys()) if (draft.values[id] !== undefined) values[id] = draft.values[id];
    return { ref, revision, tags: objectTags, fields: [...fields.values()], values };
  }

  /** 读写共用的对象检查；文档必须在调用方的项目内。写入另要求不在回收站。 */
  function admitObject(projectId: string, ref: SemanticObjectRef, forWrite: boolean) {
    if (ref.kind === 'conversation') {
      throw new SemanticLayerError('unsupported_kind', '对话暂不开放语义对象读写', { kind: ref.kind });
    }
    const record = ref.kind === 'record' ? db.prepare<[string], { container_id: string; deleted_at: number | null }>(
      'SELECT container_id, deleted_at FROM semantic_records WHERE id = ?').get(ref.id) : undefined;
    if (ref.kind === 'record' && (!record || (forWrite && record.deleted_at !== null))) {
      throw new SemanticLayerError('object_not_found', '记录不可用');
    }
    const document = documents.read(record?.container_id ?? ref.id);
    if (record && document?.deletedAt !== null) throw new SemanticLayerError('object_not_found', '记录容器不可用');
    if (!document || (forWrite && document.deletedAt !== null)) {
      throw new SemanticLayerError('object_not_found', `找不到文档 ${ref.id}`);
    }
    if (document.projectId !== projectId) {
      throw new SemanticLayerError('outside_project', '文档不在当前项目内');
    }
    if (document.nodeType === 'folder') {
      throw new SemanticLayerError('unsupported_kind', '文件夹不支持添加标签');
    }
    return { ...document, containerId:record?.container_id ?? ref.id };
  }

  const objectColumns = (ref: SemanticObjectRef) => semanticObjectColumns(ref.kind, ref.id);

  function commit(
    write: SemanticObjectWrite,
    action: ActionLedgerAction,
    change: (current: ObjectDraft) => ObjectDraft,
    claimAction?: 'claim' | 'revoke_claim',
  ): SemanticObjectState {
    return createWorkspaceWriteTransaction(db, (): SemanticObjectState => {
      const document = admitObject(write.projectId, write.ref, true);
      const current = readDraft(write.ref);
      const conversation = write.ref.kind === 'record' ? callingConversation() : null;
      const wasRevoked = activity.revoked(write.ref.id, conversation);
      if (wasRevoked && !(claimAction === 'claim' && current.revision === write.expectedRevision)) {
        throw new SemanticLayerError('claim_revoked', '该对话对这条记录的领取已被用户收回', { currentRevision: current.revision });
      }
      if (current.revision !== write.expectedRevision) {
        throw new SemanticLayerError('revision_conflict', '对象已发生变更，请重新读取后再写入', {
          currentRevision: current.revision, expectedRevision: write.expectedRevision,
        });
      }
      const next = change(current);
      if (action === 'create' && write.ref.kind === 'record')
        Object.assign(next.values, allocateRecordNumbers(db, document.containerId));
      const sameTags = next.tagIds.length === current.tagIds.length &&
        next.tagIds.every(id => current.tagIds.includes(id));
      const previousOwner = next.claimedBy === undefined ? null : activity.claimant(write.ref.id);
      const claimChanged = write.ref.kind === 'record' && next.claimedBy !== undefined && next.claimedBy !== previousOwner;
      if (claimAction === 'revoke_claim' && previousOwner) activity.rememberRevocation(write.ref.id, previousOwner);
      if (claimAction === 'claim' && wasRevoked && conversation) activity.acceptNewClaim(write.ref.id, conversation);
      if (action !== 'create' && !claimChanged && sameTags && sameValues(next.values, current.values)) {
        return project(write.ref, current.revision, current);
      }
      const at = now();
      if (claimChanged && next.claimedBy !== undefined) activity.set(write.ref.id,next.claimedBy,at);
      const revision = current.revision + 1;
      const columns = objectColumns(write.ref);
      const removed = current.tagIds.filter(id => !next.tagIds.includes(id));
      const added = next.tagIds.filter(id => !current.tagIds.includes(id));
      const removeTag = db.prepare('DELETE FROM semantic_object_tags WHERE object_kind = ? AND object_id = ? AND tag_id = ?');
      for (const id of removed) removeTag.run(write.ref.kind, write.ref.id, id);
      const insertTag = db.prepare(`
        INSERT INTO semantic_object_tags (object_kind, object_id, document_id, conversation_id, record_id, tag_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      // 标签按打上的先后排序；同一批按传入顺序，created_at 依次加一。
      added.forEach((id, index) => insertTag.run(...columns, id, at + index));
      recordSemanticObjectVersion(db, {
        kind: write.ref.kind, id: write.ref.id, revision, tagIds: next.tagIds, values: next.values, previous: current.values, at,
      });
      const actor = currentActionActor();
      if ((actor || write.ref.kind === 'record') && document.projectId) {
        ledger ??= createSqliteActionLedger(db, { now });
        const fieldIds = changedFields(current.values,next.values);
        const entry = {projectId:document.projectId, documentId:document.containerId, documentType:document.nodeType,
          action, part:'properties', beforeRef:String(current.revision), afterRef:String(revision),
          summary:{tagsAdded:added.length,tagsRemoved:removed.length,valuesChanged:fieldIds.length}};
        if (write.ref.kind === 'record') {
          ledger.recordRecordAction(actor ?? { kind: 'user' }, { ...entry, recordId: write.ref.id, fieldIds,
            action: claimAction === 'revoke_claim' ? claimAction : action });
        } else if (actor) ledger.recorderFor(actor,'fine').record(entry);
      }
      return project(write.ref, revision, next);
    })();
  }

  function taggedDraft(write: SemanticObjectWrite, current: ObjectDraft, tagIdsOrNames: readonly string[], idsOnly = false) {
    const byId = idsOnly ? tagById() : null;
    const adding = tagIdsOrNames.map(item => {
      if (!byId) return resolveTag(tags(),item);
      const tag = byId.get(item);
      if (!tag) throw new SemanticLayerError('unknown_tag','记录容器的标签已不可用');
      return tag;
    }).filter(tag => !current.tagIds.includes(tag.id));
    const values = { ...current.values };
    const allProperties = propertyById();
    for (const tag of adding) {
      for (const field of tag.fields) {
        if (field.defaultValue === undefined || values[field.propertyId] !== undefined) continue;
        const property = allProperties.get(field.propertyId);
        const value = property && references.admit(write.projectId,property,normalizeSemanticValue(property,field.defaultValue),options.references,now());
        if (value !== undefined) values[field.propertyId] = value;
      }
    }
    return { tagIds: [...current.tagIds, ...new Set(adding.map(tag => tag.id))], values };
  }

  function patchedDraft(write: SemanticObjectWrite, current: ObjectDraft, patch: Readonly<Record<string, unknown>>, idsOnly = false) {
    const state = project(write.ref, 0, current);
    const available = state.fields.map(field => field.property);
    const values = { ...current.values };
    for (const [key, raw] of Object.entries(patch)) {
      if (write.ref.kind === 'record' && (key === 'claimedByConversationId' || key === 'lastActivityAt')) {
        throw new SemanticLayerError('readonly_property','系统列只由宿主维护',{fieldId:key});
      }
      const property = idsOnly ? available.find(item => item.id === key) : findWorkspaceDefinition(available,key,'object');
      if (!property) {
        const defined = properties().some(item => item.id === key || semanticNameKey(item.name) === safeKey(key));
        throw new SemanticLayerError(
          defined ? 'field_not_available' : 'unknown_property',
          defined ? `字段“${key}”不属于这个文档的任何标签` : `没有字段“${key}”`,
          { fieldId: key, available: available.map(item => item.name) }
        );
      }
      if (property.generated) throw new SemanticLayerError('readonly_property', '自动编号由宿主分配', {fieldId:property.id, system:true});
      if (property.ownerPluginId) {
        throw new SemanticLayerError('readonly_property', `字段“${property.name}”由插件维护，只读`, { fieldId:key });
      }
      let value: SemanticValue | undefined;
      try {
        value = references.admit(write.projectId, property, normalizeSemanticValue(property, raw), options.references, now());
      } catch (error) {
        if (!(error instanceof SemanticLayerError)) throw error;
        throw new SemanticLayerError(error.code, error.message, { ...error.details, fieldId: key });
      }
      if (write.ref.kind === 'record' && !idsOnly && JSON.stringify(value) === JSON.stringify(current.values[property.id])) {
        // 人重新确认相同的值时也接管来源，内容版本保持不变。
        storeCellSource(db,write.ref.id,property.id,recordCaller(currentActionActor()).source,now());
      }
      if (value === undefined) delete values[property.id];
      else values[property.id] = value;
    }
    return { tagIds: current.tagIds, values };
  }

  const schemaChanges = createSqliteSemanticSchemaChanges({
    db, now, newId, documents, tags, properties, resolveTag, resolveProperty, assertNewName: assertNewSemanticName,
  });

  function newPropertyNameScope(tagId: string | null) {
    // 旧字段可能按工作区名称使用。绑定标签不会改变其名称范围。
    const local = tagId !== null && isDocumentRecordTag(db, tagId);
    return { local, peers: propertyNamePeers(db, null, tagId, local) };
  }

  function defineProperty(input: DefineSemanticPropertyInput, tagId: string | null = null): SemanticPropertyDefinition {
    return createWorkspaceWriteTransaction(db, (): SemanticPropertyDefinition => {
      const name = cleanNewSemanticPropertyName(input.name);
      if (!SEMANTIC_VALUE_TYPES.includes(input.valueType)) {
        throw new SemanticLayerError('invalid_definition', `不支持的字段类型：${String(input.valueType)}`, {
          valueTypes: [...SEMANTIC_VALUE_TYPES],
        });
      }
      const { local, peers } = newPropertyNameScope(tagId);
      assertNewSemanticName('property', name, peers, input.allowSimilar === true);
      if (input.generated && (!tagId || input.valueType !== 'number')) throw new SemanticLayerError('invalid_definition', '自动编号需要专属标签的数字字段');
      validateRelationTag(input.valueType,input.targetTagId,id => tags().some(tag => tag.id === id));
      const by = creator();
      const property: SemanticPropertyDefinition = {
        id: newId(), name, ...(local ? {localName:true} : {}), valueType: input.valueType, ownerPluginId: null, createdAt: now(),
        options: editSemanticOptions(input.valueType, [], (input.options ?? []).map(option =>
          typeof option === 'string' ? { name: option } : option), newId),
      };
      db.prepare(`
        INSERT INTO semantic_properties (id, name, name_key, value_type, options_json, owner_plugin_id, created_at)
        VALUES (?, ?, ?, ?, ?, NULL, ?)
      `).run(property.id, name, local ? `@${property.id}` : semanticNameKey(name), property.valueType, JSON.stringify(property.options), property.createdAt);
      db.prepare('INSERT INTO semantic_field_metadata(field_id,creator_json,target_tag_id) VALUES (?,?,?)').run(property.id,JSON.stringify(by),input.targetTagId ?? null);
      registerOptionCreators(db,property.id,[],property.options,by);
      return fieldMetadata(db)(property);
    })();
  }

  return {
    withRecordDefinitions,
    ...schemaChanges,
    readRecordCaller() {
      const {kind,conversationId,runId,agentId} = readActor();
      return {kind,conversationId,runId,agentId};
    },
    writeRecordValues(write: SemanticObjectWrite, patch: Readonly<Record<string, unknown>>, initialTags?: readonly string[]) {
      return commit(write, initialTags ? 'create' : 'set_props', current => {
        const draft = initialTags ? taggedDraft(write, current, initialTags, true) : current;
        return patchedDraft(write, draft, patch, true);
      });
    },
    revokeRecordClaim(write: SemanticObjectWrite & { ref: { kind: 'record'; id: string } }, patch: Readonly<Record<string, unknown>>) {
      return commit(write, 'set_props', current => ({ ...patchedDraft(write, current, patch, true), claimedBy: null }), 'revoke_claim');
    },
    recordLifecycleAction(project: string, id: string, action: Extract<RecordLedgerAction,'move'|'trash'|'restore'>, before:number, after:number) {
      const doc = admitObject(project,{kind:'record',id},false);
      ledger ??= createSqliteActionLedger(db,{now});
      ledger.recordRecordAction(currentActionActor() ?? {kind:'user'}, {projectId:project,recordId:id,documentId:doc.containerId,documentType:doc.nodeType,
        action,part:action==='move'?'position':'lifecycle',beforeRef:String(before),afterRef:String(after)});
    },
    snapshotRecordLifecycle(id: string) {
      // 回收与恢复也推进版本，快照要保留隐藏字段和关系目标。
      const draft = readDraft({kind:'record',id});
      const revision = draft.revision + 1;
      recordSemanticObjectVersion(db, {kind:'record', id, ...draft, revision, previous:draft.values, at:now()});
      return revision;
    },
    setRecordClaim(write: SemanticObjectWrite, claimed: boolean) {
      if (write.ref.kind !== 'record') throw new SemanticLayerError('unsupported_kind','领取者属于记录');
      return commit(write,'set_props',current => ({ ...current, claimedBy: claimed ? activity.claimForCaller() : null }), claimed ? 'claim' : undefined);
    },
    touchRecordActivity: createWorkspaceWriteTransaction(db, (projectId: string,id: string) => {
      admitObject(projectId,{kind:'record',id},true);
      return activity.touch(id,now());
    }),
    readTargets: db.transaction(references.readTargets).deferred,
    readBacklinks: db.transaction(references.readBacklinks).deferred,
    assetBacklinks: db.transaction(references.assetBacklinks).deferred,
    listBindings: bindings.list,
    setBindings: createWorkspaceWriteTransaction(db, (tagId: string, namespace: string, roles: Readonly<Record<string,string>>) => {
      const tag = tags().find(item => item.id === tagId);
      if (!tag) throw new SemanticLayerError('unknown_tag', '标签不存在');
      bindings.set(tag.id,namespace,roles,new Set(tag.fields.map(f => f.propertyId)));
    }),
    listProperties: db.transaction(properties).deferred,
    listTags: db.transaction(tags).deferred,

    /**
     * 一批对象各自的标签，按打标签的先后；给列表一次读出，不逐个 readObject。
     * 不校验对象是否存在或在哪个项目，范围由调用方给出的 ID 决定。
     */
    listObjectTags(kind: SemanticObjectKind, objectIds: readonly string[]): ReadonlyMap<string, readonly { readonly id: string; readonly name: string }[]> {
      const result = new Map<string, { id: string; name: string }[]>();
      if (!objectIds.length) return result;
      // 只读调用方给出的对象，按主键 (object_kind, object_id, …) 查，不整类读出再过滤。
      const rows = db.prepare<[string, string], { object_id: string; id: string; name: string }>(`
        SELECT object_tag.object_id, tag.id, tag.name FROM semantic_object_tags object_tag
        JOIN semantic_tags tag ON tag.id = object_tag.tag_id AND tag.deleted_at IS NULL
        WHERE object_tag.object_kind = ? AND object_tag.object_id IN (SELECT value FROM json_each(?))
        ORDER BY object_tag.object_id, object_tag.created_at, object_tag.tag_id
      `).all(kind, JSON.stringify([...new Set(objectIds)]));
      for (const row of rows) {
        const list = result.get(row.object_id) ?? [];
        list.push({ id: row.id, name: row.name });
        result.set(row.object_id, list);
      }
      return result;
    },

    /**
     * 一批对象各自的版本与字段值，只含当前标签带来的字段（与 readObject 一致）；给列表一次读出。
     * 从未写过的对象不在结果里，调用方按版本 0、没有值处理。范围由调用方给出的 ID 决定。
     */
    listObjectValues: db.transaction((kind: SemanticObjectKind, objectIds: readonly string[]): ReadonlyMap<string, { readonly revision: number; readonly values: Readonly<Values> }> => {
      const result = new Map<string, { revision: number; values: Values }>();
      if (!objectIds.length) return result;
      const wantedJson = JSON.stringify([...new Set(objectIds)]);
      const tagIdsByObject = new Map<string, string[]>();
      for (const row of db.prepare<[string, string], { object_id: string; tag_id: string }>(`
        SELECT object_tag.object_id, object_tag.tag_id FROM semantic_object_tags object_tag
        JOIN semantic_tags tag ON tag.id = object_tag.tag_id AND tag.deleted_at IS NULL
        WHERE object_tag.object_kind = ? AND object_tag.object_id IN (SELECT value FROM json_each(?))
      `).all(kind, wantedJson)) {
        tagIdsByObject.set(row.object_id, [...(tagIdsByObject.get(row.object_id) ?? []), row.tag_id]);
      }
      const fieldsByTag = new Map(tags().map(tag => [tag.id, tag.fields.map(field => field.propertyId)]));
      const rows = db.prepare<[string, string], { id: string; revision: number; property_values: string }>(`
        SELECT object_id AS id, revision, json(property_values) AS property_values
        FROM semantic_object_values WHERE object_kind = ? AND object_id IN (SELECT value FROM json_each(?))
      `).all(kind, wantedJson);
      for (const {row,values} of readSemanticValueRows(db,kind,rows)) {
        const visible = new Set((tagIdsByObject.get(row.id) ?? []).flatMap(id => fieldsByTag.get(id) ?? []));
        result.set(row.id, { revision: row.revision, values: Object.fromEntries(Object.entries(values).filter(([id]) => visible.has(id))) });
      }
      return result;
    }).deferred,

    /** 新建前查相近名称，给调用方提示复用。 */
    findSimilar(kind: 'tag' | 'property', name: string) {
      const existing = kind === 'tag' ? tags() : propertyNamePeers(db, null, null, false);
      return findSimilarSemanticNames(name, existing).map(item => ({ id: item.id, name: item.name }));
    },

    findAvailablePropertyName(tagId: string, candidates: readonly string[]) {
      const { peers } = newPropertyNameScope(tagId);
      return findAvailableSemanticPropertyName(candidates, peers);
    },

    defineProperty: (input: DefineSemanticPropertyInput) => defineProperty(input),

    defineTag(input: DefineSemanticTagInput): SemanticTagDefinition {
      return createWorkspaceWriteTransaction(db, (): SemanticTagDefinition => {
        const name = cleanSemanticName(input.name);
        assertNewSemanticName('tag', name, tags(), input.allowSimilar === true);
        const fields = normalizeFields(input.fields ?? [], properties());
        const tag = { id: newId(), name, createdAt: now() };
        const by = creator();
        db.prepare(`
          INSERT INTO semantic_tags (
            id, name, name_key, color, created_at, created_by_kind, created_conversation_id, created_agent_id, created_root_agent_id
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
        `).run(tag.id, name, semanticNameKey(name), tag.createdAt, by.kind, by.conversationId, by.agentId, by.rootAgentId);
        writeTagFields(tag.id, fields);
        return tags().find(item => item.id === tag.id) ?? { ...tag, fields: [] };
      })();
    },

    /** 直接追加，软删除字段仍保留自己的位置，之后撤回能重新显示。 */
    defineTagProperty: createWorkspaceWriteTransaction(db, (tagId: string, input: DefineSemanticPropertyInput) => {
      if (!tags().some(tag => tag.id === tagId)) throw new SemanticLayerError('unknown_tag', '标签不存在');
      const property = defineProperty(input, tagId);
      db.prepare(`INSERT INTO semantic_tag_fields (tag_id, property_id, position)
        SELECT ?, ?, coalesce(max(position) + 1, 0) FROM semantic_tag_fields WHERE tag_id = ?`).run(tagId, property.id, tagId);
      if (input.generated) {
        initializeRecordSequence(db, tagId, property.id, now());
        return {...property, generated:input.generated};
      }
      return property;
    }),

    readDefinitionRevision(): number {
      return db.prepare<[], { revision: number }>('SELECT revision FROM semantic_record_definition_clock WHERE id=1').get()?.revision ?? 0;
    },

    /** 替换标签带的字段。对象的字段随之实时变化；已存的值不动，字段移回来时恢复显示。 */
    setTagFields(tagIdOrName: string, fields: readonly SemanticTagField[]) {
      return createWorkspaceWriteTransaction(db, () => {
        const tag = resolveTag(tags(), tagIdOrName);
        const next = normalizeFields(fields, properties());
        if (isDocumentRecordTag(db, tag.id)) assertDistinctFieldNames(next.map(field => field.property));
        const removedBindings = bindings.detach(tag.id,new Set(next.map(f => f.property.id)));
        writeTagFields(tag.id,next);
        return { ...resolveTag(tags(), tag.id), removedBindings };
      })();
    },

    readObject: db.transaction((projectId: string, ref: SemanticObjectRef): SemanticObjectState => {
      admitObject(projectId, ref, false);
      const draft = readDraft(ref);
      return project(ref, draft.revision, draft);
    }).deferred,

    /** 打标签：新标签的字段默认值只在对象还没有该值时写一次。 */
    tagObject(write: SemanticObjectWrite, tagIdsOrNames: readonly string[]): SemanticObjectState {
      return commit(write, 'tag', current => taggedDraft(write, current, tagIdsOrNames));
    },

    /** 去掉标签：它带来的字段不再显示，值保留，重新打上即恢复。 */
    untagObject(write: SemanticObjectWrite, tagIdsOrNames: readonly string[]): SemanticObjectState {
      return commit(write, 'untag', current => {
        const all = tags();
        const removing = new Set(tagIdsOrNames.map(item => resolveTag(all, item).id));
        return { tagIds: current.tagIds.filter(id => !removing.has(id)), values: current.values };
      });
    },

    /**
     * 恢复到某个版本的标签与值（0 表示从未打过标签），用于按运行撤回。恢复本身是一次新写入，
     * 也要期望版本、也入账；只保留最近 50 个版本，更早的报错。已删除的标签不会被恢复。
     */
    restoreObject(write: SemanticObjectWrite, toRevision: number): SemanticObjectState {
      return commit(write, 'set_props', current => {
        // 旧快照可能早于编号列的建立；撤回内容保留此行后来分配的号码（含软删除列）。
        const generated: Values = {};
        if (write.ref.kind === 'record') {
          const fields = db.prepare<[string],{field_id:string}>(`SELECT s.field_id FROM semantic_record_sequences s
            JOIN semantic_records r ON r.container_id=s.container_id WHERE r.id=?`).all(write.ref.id);
          for (const {field_id} of fields) if (current.values[field_id] !== undefined) generated[field_id] = current.values[field_id];
        }
        if (toRevision === 0) return { tagIds: [], values: generated, claimedBy: null };
        const row = db.prepare<[string, string, number], { tag_ids_json: string; property_values: string }>(`
          SELECT tag_ids_json, json(property_values) AS property_values FROM semantic_published_versions
          WHERE object_kind = ? AND object_id = ? AND revision = ?
        `).get(write.ref.kind, write.ref.id, toRevision);
        if (!row) {
          throw new SemanticLayerError('invalid_value', `版本 ${toRevision} 不在保留范围内（每个对象保留最近 ${KEPT_SEMANTIC_VERSIONS} 个版本）`);
        }
        const active = new Set(tags().map(tag => tag.id));
        // 旧版本的值按写入时的定义存放；字段之后改过类型或选项时，按当前定义转换，放不下的清除。
        // 已删除字段的值原样保留，撤回删除后照旧显示。
        const definitions = new Map(properties().map(property => [property.id, property]));
        const values: Values = {};
        for (const [propertyId, value] of Object.entries(JSON.parse(row.property_values) as Values)) {
          const property = definitions.get(propertyId);
          const conformed = property ? conformSemanticValue(property, value) : value;
          if (conformed !== undefined) values[propertyId] = conformed;
        }
        return {
          ...(write.ref.kind === 'record' ? { claimedBy: activity.previous(write.ref.id,toRevision) } : {}),
          tagIds: (JSON.parse(row.tag_ids_json) as string[]).filter(id => active.has(id)),
          values: {...values,...generated},
        };
      });
    },

    /** 写字段值：只能写对象当前标签带来的字段；`null`、空字符串、空列表都表示清除。 */
    setValues(write: SemanticObjectWrite, patch: Readonly<Record<string, unknown>>): SemanticObjectState {
      return commit(write, 'set_props', current => patchedDraft(write, current, patch));
    },
  };
}

function changedFields(before: Values, after: Values) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

/** 查找时名称不合法就当作找不到，不让查询报“名称不合法”。 */
function safeKey(raw: string): string | null {
  try {
    return semanticNameKey(raw);
  } catch {
    return null;
  }
}

export type SqliteSemanticLayer = ReturnType<typeof createSqliteSemanticLayer>;
