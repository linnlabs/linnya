import { createSchemaChangeHistory, type ChangeRow } from './semanticSchemaChangeHistory';
import { withRetypePlan } from './retypeSnapshots';
import { readRetypePreview, planRetypeValues, planRestoredValues } from './retypePlans';
import { publishRetypeValues } from './retypeObjectValues';
import { propertyNamePeers } from './propertyNamePeers';
import { isDocumentRecordTag } from './records/documentRecordTags';
import { registerOptionCreators } from './fieldMetadata';
import { readSemanticValues } from './records/referenceValues';
import type { DefaultChange, ObjectValueChange, RevertAdjustments, UndoData, ValueBefore } from '../../features/schema-changes/definitions/semanticChangeUndo';
import { previewInRolledBackTransaction } from '../../../../shared/database/previewInRolledBackTransaction';
import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';

import {
  SemanticLayerError,
  type SemanticDocumentPort,
  type SemanticObjectKind,
  type SemanticObjectRef,
  type SemanticPropertyDefinition,
  type SemanticSelectOption,
  type SemanticTagDefinition,
  type SemanticValue,
  type SemanticValueType,
} from '../../definitions/semanticLayer';
import {
  cleanSemanticName,
  semanticNameKey,
  assertNotBuiltinFieldName,
  builtinFieldNamed,
  convertSemanticValue,
  type SemanticNumberToText,
  keepExistingOptions,
  editSemanticOptions,
  assertEditedValueCanRevert,
  reconstructLegacySchemaChangeValue,
  translateSchemaChangeValue,
  validateRelationTag,
} from '@app/schemas/semantic-field-values';
import {
  type SemanticOptionInput,
  type SemanticSchemaChange,
  type SemanticTagImpact,
  type SemanticTypeChangePreview,
  type SemanticUndoResult,
} from '../../features/schema-changes/definitions/semanticSchemaChanges';
import { createSemanticActorReader, recordSemanticObjectVersion, semanticObjectColumns } from './semanticObjectStorage';

type Values = Record<string, SemanticValue>;

interface ObjectRow { readonly object_kind: SemanticObjectKind; readonly object_id: string }
interface TaggedRow extends ObjectRow { readonly created_at: number }
interface ValuedRow extends ObjectRow { readonly property_values: string }
interface DefaultRow { readonly tag_id: string; readonly default_json: string }

export interface SemanticSchemaChangeContext {
  readonly db: Database.Database;
  readonly now: () => number;
  readonly newId: () => string;
  readonly documents: SemanticDocumentPort;
  readonly tags: () => SemanticTagDefinition[];
  readonly properties: () => SemanticPropertyDefinition[];
  readonly resolveTag: (all: readonly SemanticTagDefinition[], idOrName: string) => SemanticTagDefinition;
  readonly resolveProperty: (all: readonly SemanticPropertyDefinition[], idOrName: string) => SemanticPropertyDefinition;
  readonly assertNewName: (
    kind: 'tag' | 'property', name: string,
    existing: readonly { readonly id: string; readonly name: string }[], allowSimilar: boolean
  ) => void;
}

function withoutKey(values: Values, key: string): Values {
  return Object.fromEntries(Object.entries(values).filter(([id]) => id !== key));
}

/**
 * 标签与字段本身的改动。每个操作是一个事务，记一行改动批次；受影响对象各加一个版本、留快照，
 * 让别处按旧版本的写入报冲突。撤回按差量反向应用，不整份覆盖，之后别处对同一对象的改动保留。
 */
export function createSqliteSemanticSchemaChanges(context: SemanticSchemaChangeContext) {
  const { db, now, newId, documents } = context;
  const actor = createSemanticActorReader(db);

  const { record, toChange, readChangeRow, undoData, listChanges } = createSchemaChangeHistory(
    db,
    newId,
    actor
  );

  const readValues = db.prepare<[string, string], { revision: number; property_values: string }>(`
    SELECT revision, json(property_values) AS property_values
    FROM semantic_object_values WHERE object_kind = ? AND object_id = ?
  `);
  const readTagIds = db.prepare<[string, string], { tag_id: string }>(`
    SELECT object_tag.tag_id FROM semantic_object_tags object_tag
    JOIN semantic_tags tag ON tag.id = object_tag.tag_id AND tag.deleted_at IS NULL
    WHERE object_tag.object_kind = ? AND object_tag.object_id = ?
    ORDER BY object_tag.created_at, object_tag.tag_id
  `);
  const taggedWith = db.prepare<[string], TaggedRow>(`
    SELECT object_kind, object_id, created_at FROM semantic_object_tags WHERE tag_id = ? ORDER BY object_kind, object_id
  `);
  const valuedWith = db.prepare<[string], ValuedRow>(`
    SELECT object_kind, object_id, json(property_values) AS property_values FROM semantic_object_values
    WHERE json_type(property_values, '$."' || ? || '"') IS NOT NULL
    ORDER BY updated_at, object_id, object_kind
  `);
  // 含已软删除标签的字段：撤回删除标签后默认值也要和字段定义一致。
  const defaultsOf = db.prepare<[string], DefaultRow>(`
    SELECT tag_id, default_json FROM semantic_tag_fields
    WHERE property_id = ? AND default_json IS NOT NULL ORDER BY tag_id
  `);
  const readDefault = db.prepare<[string, string], { default_json: string | null }>(
    'SELECT default_json FROM semantic_tag_fields WHERE tag_id = ? AND property_id = ?'
  );
  const writeDefault = db.prepare('UPDATE semantic_tag_fields SET default_json = ? WHERE tag_id = ? AND property_id = ?');
  const insertObjectTag = db.prepare(`
    INSERT OR IGNORE INTO semantic_object_tags (object_kind, object_id, document_id, conversation_id, record_id, tag_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const deleteObjectTag = db.prepare('DELETE FROM semantic_object_tags WHERE object_kind = ? AND object_id = ? AND tag_id = ?');

  const columns = semanticObjectColumns;

  /** 对象仍在（文档没被物理删除）。对话对象第一版不开放，按不存在处理。 */
  function objectExists(kind: SemanticObjectKind, id: string): boolean {
    if (kind === 'record') return !!db.prepare('SELECT 1 FROM semantic_records WHERE id = ?').get(id);
    return kind === 'document' && documents.read(id) !== null;
  }

  /** 改过标签或值后给对象加一个版本并留快照；mutate 给出新值时一并写入。 */
  function bumpObject(kind: SemanticObjectKind, id: string, at: number, mutate?: (values: Values) => Values): void {
    const row = readValues.get(kind, id);
    const current = row ? readSemanticValues(db, { kind, id }, row.property_values) : {};
    const values = mutate ? mutate({ ...current }) : current;
    const revision = (row?.revision ?? 0) + 1;
    const tagIds = readTagIds.all(kind, id).map(item => item.tag_id);
    recordSemanticObjectVersion(db, { kind, id, revision, tagIds, values, previous: current, at });
  }

  function definitionRow(table: 'semantic_tags' | 'semantic_properties', id: string) {
    return db.prepare<[string], { name: string; deleted_at: number | null }>(`SELECT name, deleted_at FROM ${table} WHERE id = ?`).get(id);
  }

  function renameKey(table: 'semantic_tags' | 'semantic_properties', id: string, name: string) {
    const key = semanticNameKey(name);
    db.prepare(`UPDATE ${table} SET name=?, name_key=CASE WHEN name_key GLOB '@*' THEN name_key ELSE ? END WHERE id=?`).run(name,key,id);
  }

  function namePeers(table: 'semantic_tags' | 'semantic_properties', id: string) {
    if (table === 'semantic_tags') return context.tags().filter(tag => tag.id !== id);
    const local = !!db.prepare("SELECT 1 FROM semantic_properties WHERE id=? AND name_key GLOB '@*'").get(id);
    return propertyNamePeers(db,id,null,local);
  }

  /** 撤回删除或合并前，名称不能已被新建的同名定义占用。 */
  function assertNameFree(table: 'semantic_tags' | 'semantic_properties', id: string, label: string): void {
    const row = definitionRow(table, id);
    if (!row) throw new SemanticLayerError('undo_conflict', `${label}已不存在，无法撤回`);
    const taken = namePeers(table,id).find(other => semanticNameKey(other.name) === semanticNameKey(row.name));
    if (taken) {
      throw new SemanticLayerError('undo_conflict', `已存在同名项“${taken.name}”，重命名或删除后才能撤回`);
    }
  }

  function writeOptions(propertyId: string, valueType: SemanticValueType, options: readonly SemanticSelectOption[]): void {
    db.prepare('UPDATE semantic_properties SET value_type = ?, options_json = ? WHERE id = ?')
      .run(valueType, JSON.stringify(options), propertyId);
  }

  function setRelationTarget(propertyId: string, tagId: string | null) {
    db.prepare('UPDATE semantic_field_metadata SET target_tag_id=? WHERE field_id=?').run(tagId,propertyId);
  }

  function propertyDefaults(propertyId: string): { readonly tagId: string; readonly value: SemanticValue }[] {
    return defaultsOf.all(propertyId).map(row => ({ tagId: row.tag_id, value: JSON.parse(row.default_json) as SemanticValue }));
  }

  /** 按 next 改写这个字段在各标签上的默认值；返回值 undefined 表示清除。只记真正变了的。 */
  function rewriteDefaults(
    propertyId: string,
    next: (value: SemanticValue) => SemanticValue | undefined,
    skipTagIds: ReadonlySet<string> = new Set(),
  ): DefaultChange[] {
    const changes: DefaultChange[] = [];
    for (const { tagId, value } of propertyDefaults(propertyId)) {
      if (skipTagIds.has(tagId)) continue;
      const after = next(value) ?? null;
      if (JSON.stringify(after) === JSON.stringify(value)) continue;
      writeDefault.run(after === null ? null : JSON.stringify(after), tagId, propertyId);
      changes.push({ tagId, before: value, after });
    }
    return changes;
  }

  /** 撤回默认值：之后又被改过的（当前不再是 after）保留，不覆盖。返回改回了的标签。 */
  function restoreDefaults(propertyId: string, changes: readonly DefaultChange[]): Set<string> {
    const restored = new Set<string>();
    for (const change of changes) {
      const row = readDefault.get(change.tagId, propertyId);
      if (!row) continue;
      const current = row.default_json === null ? null : JSON.parse(row.default_json) as SemanticValue;
      if (JSON.stringify(current) !== JSON.stringify(change.after)) continue;
      writeDefault.run(JSON.stringify(change.before), change.tagId, propertyId);
      restored.add(change.tagId);
    }
    return restored;
  }

  function editableProperty(idOrName: string): SemanticPropertyDefinition {
    const property = context.resolveProperty(context.properties(), idOrName);
    if (property.ownerPluginId) {
      throw new SemanticLayerError('readonly_property', `字段“${property.name}”由插件维护，无法在此修改`);
    }
    return property;
  }

  function rename(kind: 'tag' | 'property', idOrName: string, rawName: string, allowSimilar: boolean): SemanticSchemaChange {
    return createWorkspaceWriteTransaction(db, (): SemanticSchemaChange => {
      const name = cleanSemanticName(rawName);
      const table = kind === 'tag' ? 'semantic_tags' : 'semantic_properties';
      const target = kind === 'tag' ? context.resolveTag(context.tags(), idOrName) : editableProperty(idOrName);
      if (kind === 'property' && name.includes('.')) {
        throw new SemanticLayerError('reserved_name', '字段名不能含“.”：带点的名称留给插件声明的字段');
      }
      if (kind === 'property') assertNotBuiltinFieldName(name);
      if (name === target.name) {
        throw new SemanticLayerError('invalid_definition', `新名称与原名称相同：“${name}”`);
      }
      const others = namePeers(table,target.id);
      context.assertNewName(kind, name, others, allowSimilar);
      renameKey(table,target.id,name);
      const at = now();
      return kind === 'tag'
        ? record({ kind: 'rename_tag', from: target.name, to: name }, { kind: 'rename_tag', tagId: target.id, from: target.name, to: name }, at)
        : record({ kind: 'rename_property', from: target.name, to: name }, { kind: 'rename_property', propertyId: target.id, from: target.name, to: name }, at);
    })();
  }

  function tagImpact(sourceIdOrName: string, targetIdOrName?: string): SemanticTagImpact & { readonly rows: readonly TaggedRow[] } {
    const all = context.tags();
    const source = context.resolveTag(all, sourceIdOrName);
    const target = targetIdOrName === undefined ? undefined : context.resolveTag(all, targetIdOrName);
    if (isDocumentRecordTag(db, source.id) || (target && isDocumentRecordTag(db, target.id))) {
      throw new SemanticLayerError('invalid_definition', '文档专属标签随文档管理，不能单独删除或合并');
    }
    if (target && target.id === source.id) {
      throw new SemanticLayerError('invalid_definition', '不能将标签合并至自身');
    }
    const rows = taggedWith.all(source.id);
    const targetObjects = new Set(target ? taggedWith.all(target.id).map(row => `${row.object_kind}:${row.object_id}`) : []);
    const fieldNames = new Map(context.properties().map(property => [property.id, property.name]));
    return {
      tag: { id: source.id, name: source.name },
      rows,
      objects: rows.map(row => ({ kind: row.object_kind, id: row.object_id })),
      alreadyTarget: rows.filter(row => targetObjects.has(`${row.object_kind}:${row.object_id}`))
        .map(row => ({ kind: row.object_kind, id: row.object_id })),
      addedFields: target
        ? source.fields.filter(field => !target.fields.some(existing => existing.propertyId === field.propertyId))
          .flatMap(field => fieldNames.get(field.propertyId) ?? [])
        : [],
    };
  }

  function editableType(idOrName: string) {
    const property = editableProperty(idOrName);
    if (property.generated)
      throw new SemanticLayerError('readonly_property', '自动编号字段不能改型');
    return property;
  }

  function typePreview(idOrName: string, toType: SemanticValueType, projectId?: string, numberToText?: SemanticNumberToText) {
    const property = editableType(idOrName);
    return readRetypePreview(
      db,
      documents,
      property,
      toType,
      propertyDefaults(property.id).map(d => d.value),
      newId,
      projectId,
      numberToText
    );
  }

  function applyUndo(undo: Exclude<UndoData,{kind:'change_property_type'}>, at: number): RevertAdjustments | null {
    switch (undo.kind) {
      case 'rename_tag':
      case 'rename_property': {
        const table = undo.kind === 'rename_tag' ? 'semantic_tags' : 'semantic_properties';
        const id = undo.kind === 'rename_tag' ? undo.tagId : undo.propertyId;
        const row = definitionRow(table, id);
        if (!row || row.deleted_at !== null) throw new SemanticLayerError('undo_conflict', `“${undo.to}”已被删除，无法恢复原名称`);
        if (row.name !== undo.to) throw new SemanticLayerError('undo_conflict', `“${undo.to}”之后又改名为“${row.name}”，撤回后续改动后才能撤回此项`);
        if (undo.kind === 'rename_property' && builtinFieldNamed(undo.from)) {
          throw new SemanticLayerError('undo_conflict', `原名称“${undo.from}”与内建字段冲突，无法恢复`);
        }
        const taken = namePeers(table,id).find(other => semanticNameKey(other.name) === semanticNameKey(undo.from));
        if (taken) throw new SemanticLayerError('undo_conflict', `已存在“${taken.name}”，无法恢复原名称`);
        renameKey(table,id,undo.from);
        return null;
      }
      case 'merge_tags': {
        assertNameFree('semantic_tags', undo.sourceId, '原标签');
        db.prepare('UPDATE semantic_tags SET deleted_at = NULL WHERE id = ?').run(undo.sourceId);
        const removeField = db.prepare('DELETE FROM semantic_tag_fields WHERE tag_id = ? AND property_id = ?');
        for (const propertyId of undo.addedFields) removeField.run(undo.targetId, propertyId);
        for (const object of undo.objects) {
          if (!objectExists(object.kind, object.id)) continue;
          insertObjectTag.run(...columns(object.kind, object.id), undo.sourceId, object.createdAt);
          if (!object.hadTarget) deleteObjectTag.run(object.kind, object.id, undo.targetId);
          bumpObject(object.kind, object.id, at);
        }
        return null;
      }
      case 'delete_tag': {
        assertNameFree('semantic_tags', undo.tagId, '标签');
        db.prepare('UPDATE semantic_tags SET deleted_at = NULL WHERE id = ?').run(undo.tagId);
        for (const object of undo.objects) {
          if (!objectExists(object.kind, object.id)) continue;
          insertObjectTag.run(...columns(object.kind, object.id), undo.tagId, object.createdAt);
          bumpObject(object.kind, object.id, at);
        }
        return null;
      }
      case 'delete_property': {
        assertNameFree('semantic_properties', undo.propertyId, '字段');
        db.prepare('UPDATE semantic_properties SET deleted_at = NULL WHERE id = ?').run(undo.propertyId);
        return null;
      }
      case 'update_options': {
        const property = context.properties().find(item => item.id === undo.propertyId);
        if (!property) throw new SemanticLayerError('undo_conflict', '此字段已被删除，撤回删除操作后才能继续');
        if (JSON.stringify(property.options) !== JSON.stringify(undo.after)) {
          throw new SemanticLayerError('undo_conflict', `“${property.name}”之后又修改了选项，撤回后续改动后才能撤回此项`);
        }
        const reverted = { ...property,options:undo.before };
        // 改动之后才写入的值与默认值是按改后的定义写的：按回退后的定义转换，放不下的清除。
        const revert = (value: SemanticValue) => translateSchemaChangeValue(undo.kind, value, property, reverted);
        writeOptions(property.id, reverted.valueType, reverted.options);
        const restoredDefaults = restoreDefaults(property.id, undo.defaults ?? []);
        const adjustedDefaults = rewriteDefaults(property.id, revert, restoredDefaults);
        const restoredObjects = new Set<string>();
        for (const item of undo.values) {
          if (!objectExists(item.kind, item.id)) continue;
          const row = readValues.get(item.kind, item.id);
          const current = row ? readSemanticValues(db, item, row.property_values)[property.id] : undefined;
          const expectedValue = item.after === undefined
            ? reconstructLegacySchemaChangeValue(undo.kind, item.before, reverted, property) : item.after ?? undefined;
          if (JSON.stringify(current) !== JSON.stringify(expectedValue)) {
            if (current !== undefined) assertEditedValueCanRevert(property.name, item.id, current, revert(current));
            continue;
          }
          restoredObjects.add(`${item.kind}:${item.id}`);
          bumpObject(item.kind, item.id, at, values => ({ ...values, [property.id]: item.before }));
        }
        const adjustedValues: ValueBefore[] = [];
        for (const row of valuedWith.all(property.id)) {
          if (restoredObjects.has(`${row.object_kind}:${row.object_id}`)) continue;
          const before = readSemanticValues(db, { kind: row.object_kind, id: row.object_id }, row.property_values)[property.id];
          if (before === undefined) continue;
          const after = revert(before);
          if (JSON.stringify(after) === JSON.stringify(before)) continue;
          adjustedValues.push({ kind: row.object_kind, id: row.object_id, before });
          bumpObject(row.object_kind, row.object_id, at, values => (
            after === undefined ? withoutKey(values, property.id) : { ...values, [property.id]: after }
          ));
        }
        return { values: adjustedValues, defaults: adjustedDefaults };
      }
    }
  }

  // 正式执行与试做共用改动集合。文档管理入口只显示其中的文档数量，记录可与文档同 ID。
  const updateOptions = createWorkspaceWriteTransaction(db, (idOrName: string, input: readonly SemanticOptionInput[]) => {
    const property = editableProperty(idOrName);
    if (property.valueType !== 'select' && property.valueType !== 'multi_select') {
      throw new SemanticLayerError('invalid_definition', `“${property.name}”不是单选或多选，没有选项`);
    }
    const after = editSemanticOptions(property.valueType, property.options, input, newId);
    registerOptionCreators(db,property.id,property.options,after,actor());
    const kept = new Set(after.map(option => option.id));
    const removed = property.options.filter(option => !kept.has(option.id));
    const removedIds = new Set(removed.map(option => option.id));
    const at = now();
    writeOptions(property.id, property.valueType, after);
    const values: ObjectValueChange[] = [];
    if (removedIds.size) {
      for (const row of valuedWith.all(property.id)) {
        const before = readSemanticValues(db, { kind: row.object_kind, id: row.object_id }, row.property_values)[property.id];
        if (before === undefined) continue;
        const list = Array.isArray(before) ? before : [before];
        if (!list.some(id => typeof id === 'string' && removedIds.has(id))) continue;
        const next = keepExistingOptions({ ...property, options: after }, before);
        values.push({ kind: row.object_kind, id: row.object_id, before, after: next ?? null });
        bumpObject(row.object_kind, row.object_id, at, current => next === undefined
          ? withoutKey(current, property.id) : { ...current, [property.id]: next });
      }
    }
    const defaults = removedIds.size ? rewriteDefaults(property.id, value => {
      const list = Array.isArray(value) ? value : [value];
      const rest = list.filter(id => typeof id === 'string' && !removedIds.has(id));
      if (rest.length === list.length) return value;
      return property.valueType === 'multi_select' && rest.length ? rest : undefined;
    }) : [];
    const beforeById = new Map(property.options.map(option => [option.id, option.name]));
    const change = record(
      {
        kind: 'update_options', property: property.name,
        added: after.filter(option => !beforeById.has(option.id)).map(option => option.name),
        renamed: after.flatMap(option => {
          const from = beforeById.get(option.id);
          return from !== undefined && from !== option.name ? [{ from, to: option.name }] : [];
        }),
        removed: removed.map(option => option.name),
        objects: values.length,
      },
      { kind: 'update_options', propertyId: property.id, before: property.options, after, values, defaults },
      at,
    );
    return { change, impact: { removed: removed.map(option => option.name), documents: values.filter(v => v.kind === 'document').length } };
  });

  function prepareTypeChange<T>(
    idOrName: string,
    toType: SemanticValueType,
    expectedImpact: string | undefined,
    finish: (commit: () => SemanticSchemaChange) => T,
    numberToText?: SemanticNumberToText,
    targetTagId?: string
  ): T {
    return withRetypePlan(
      db,
      now,
      false,
      () => {
        const property = editableType(idOrName);
        // 与新建字段同一条校验。准备阶段读到的标签在提交前若被删改，定义水位会变，提交时整批报冲突。
        validateRelationTag(toType, targetTagId, id => context.tags().some(tag => tag.id === id));
        const { stage, preview } = planRetypeValues(
          db,
          property,
          toType,
          propertyDefaults(property.id).map(d => d.value),
          newId,
          expectedImpact,
          numberToText
        );
        return {
          field: property.id,
          stage,
          write: (edited, token) => {
            const at = now();
            registerOptionCreators(db, property.id, property.options, preview.toOptions, actor());
            // 改成关系时写入调用方选的目标，省略即不限目标；离开关系时去掉原目标。
            const nextTargetTagId =
              toType === 'object_refs' ? (targetTagId ?? property.targetTagId ?? null) : null;
            if (targetTagId !== undefined) setRelationTarget(property.id, targetTagId);
            else if (toType !== 'object_refs' && property.targetTagId)
              setRelationTarget(property.id, null);
            writeOptions(property.id, toType, preview.toOptions);
            const defaults = rewriteDefaults(property.id, value => {
              const outcome = convertSemanticValue(property, value, toType, preview.toOptions, numberToText);
              return outcome.kind === 'converted' ? outcome.value : undefined;
            });
            publishRetypeValues(db, property.id, at, edited);
            return record(
              {
                kind: 'change_property_type',
                property: property.name,
                fromType: property.valueType,
                toType,
                objects: preview.total,
                failed: preview.failed + preview.emptied,
              },
              {
                kind: 'change_property_type',
                propertyId: property.id,
                from: {
                  valueType: property.valueType,
                  options: property.options,
                  targetTagId: property.targetTagId,
                },
                // 改型记录改后实际写入的关系目标。关系之间可以换目标后再改回同一类型，
                // 只比类型或选项发现不了，撤回更早的改型就会覆盖后来选的关联表；旧记录没有这个字段，
                // 撤回时仍按原来的类型与选项规则处理。
                to: { valueType: toType, options: preview.toOptions, targetTagId: nextTargetTagId },
                historyToken: token,
                defaults,
              },
              at
            );
          },
        };
      },
      finish
    );
  }

  function prepareUndo<T>(id: string, finish: (commit: () => SemanticSchemaChange) => T): T {
    const live = () => {
      const row = readChangeRow(id);
      if (row.undone_at !== null)
        throw new SemanticLayerError('already_undone', '这批改动已撤回');
      return row;
    };
    const mark = (row: ChangeRow, at: number) => {
      db.prepare('UPDATE semantic_schema_changes SET undone_at=? WHERE id=?').run(at, id);
      return toChange({ ...row, undone_at: at });
    };
    if (live().kind !== 'change_property_type')
      return finish(
        createWorkspaceWriteTransaction(db, () => {
          const row = live(),
            undo = undoData(row),
            at = now();
          if (undo.kind === 'change_property_type') throw new Error('改动记录的种类不符');
          const reverted = applyUndo(undo, at);
          if (reverted && (reverted.values.length || reverted.defaults.length))
            db.prepare('UPDATE semantic_schema_changes SET undo_json=? WHERE id=?').run(
              JSON.stringify({ ...undo, reverted }),
              id
            );
          return mark(row, at);
        })
      );
    return withRetypePlan(
      db,
      now,
      true,
      () => {
        const row = live(),
          undo = undoData(row);
        if (undo.kind !== 'change_property_type') throw new Error('改动记录的种类不符');
        const property = context.properties().find(p => p.id === undo.propertyId);
        if (!property)
          throw new SemanticLayerError('undo_conflict', '此字段已被删除，撤回删除操作后才能继续');
        if (property.valueType !== undo.to.valueType)
          throw new SemanticLayerError(
            'undo_conflict',
            `“${property.name}”之后又修改了类型，撤回后续改动后才能撤回此项`
          );
        if (JSON.stringify(property.options) !== JSON.stringify(undo.to.options))
          throw new SemanticLayerError(
            'undo_conflict',
            `“${property.name}”之后又修改了选项，撤回后续改动后才能撤回此项`
          );
        if (
          undo.to.targetTagId !== undefined &&
          (property.targetTagId ?? null) !== undo.to.targetTagId
        )
          throw new SemanticLayerError(
            'undo_conflict',
            `“${property.name}”之后又改过关联目标，先撤回后来的改动`
          );
        const target = undo.from.targetTagId;
        if (target && !context.tags().some(tag => tag.id === target))
          throw new SemanticLayerError('undo_conflict', '原关系目标标签已不可用，无法撤回改型');
        const reverted = {
          ...property,
          valueType: undo.from.valueType,
          options: undo.from.options,
        };
        const { stage, revert } = planRestoredValues(db, id, undo, property, reverted);
        return {
          field: property.id,
          stage,
          write: (edited, token) => {
            const current = live();
            const at = now();
            setRelationTarget(property.id, target ?? null);
            writeOptions(property.id, reverted.valueType, reverted.options);
            const restored = restoreDefaults(property.id, undo.defaults ?? []);
            const defaults = rewriteDefaults(property.id, revert, restored);
            publishRetypeValues(db, property.id, at, edited);
            if (
              defaults.length ||
              db.prepare('SELECT 1 FROM retype_stage.cells WHERE adjusted LIMIT 1').get()
            ) {
              db.prepare(
                `UPDATE semantic_schema_changes SET undo_json=json_set(undo_json,'$.reverted',json(?)) WHERE id=?`
              ).run(JSON.stringify({ historyToken: token, defaults }), id);
            }
            return mark(current, at);
          },
        };
      },
      finish
    );
  }
  return {
    renameTag(idOrName: string, name: string, options: { readonly allowSimilar?: boolean } = {}): SemanticSchemaChange {
      return rename('tag', idOrName, name, options.allowSimilar === true);
    },

    renameProperty(idOrName: string, name: string, options: { readonly allowSimilar?: boolean } = {}): SemanticSchemaChange {
      return rename('property', idOrName, name, options.allowSimilar === true);
    },

    /** 删除或合并前的影响范围：带这个标签的对象；合并时另给已带目标标签的对象和目标要加的字段。 */
    previewTagChange(sourceIdOrName: string, targetIdOrName?: string): SemanticTagImpact {
      const impact = tagImpact(sourceIdOrName, targetIdOrName);
      return { tag: impact.tag, objects: impact.objects, alreadyTarget: impact.alreadyTarget, addedFields: impact.addedFields };
    },

    /**
     * 合并：带来源标签的对象改带目标标签（已带的只去掉来源），目标标签补上来源带的字段，
     * 来源标签软删除。对象的字段值不动。
     */
    mergeTags(sourceIdOrName: string, targetIdOrName: string): SemanticSchemaChange {
      return createWorkspaceWriteTransaction(db, (): SemanticSchemaChange => {
        const all = context.tags();
        const source = context.resolveTag(all, sourceIdOrName);
        const target = context.resolveTag(all, targetIdOrName);
        const impact = tagImpact(source.id, target.id);
        const at = now();
        const hadTarget = new Set(impact.alreadyTarget.map(ref => `${ref.kind}:${ref.id}`));
        const addedFields = source.fields.filter(field => !target.fields.some(existing => existing.propertyId === field.propertyId));
        const position = db.prepare<[string], { next: number }>(
          'SELECT COALESCE(MAX(position) + 1, 0) AS next FROM semantic_tag_fields WHERE tag_id = ?'
        ).get(target.id)?.next ?? 0;
        addedFields.forEach((field, index) => db.prepare(
          'INSERT INTO semantic_tag_fields (tag_id, property_id, position, default_json) VALUES (?, ?, ?, ?)'
        ).run(target.id, field.propertyId, position + index, field.defaultValue === undefined ? null : JSON.stringify(field.defaultValue)));
        const objects = impact.rows.map(row => ({
          kind: row.object_kind, id: row.object_id, createdAt: row.created_at,
          hadTarget: hadTarget.has(`${row.object_kind}:${row.object_id}`),
        }));
        for (const object of objects) {
          deleteObjectTag.run(object.kind, object.id, source.id);
          if (!object.hadTarget) insertObjectTag.run(...columns(object.kind, object.id), target.id, object.createdAt);
          bumpObject(object.kind, object.id, at);
        }
        db.prepare('UPDATE semantic_tags SET deleted_at = ? WHERE id = ?').run(at, source.id);
        return record(
          { kind: 'merge_tags', source: source.name, target: target.name, objects: objects.length },
          { kind: 'merge_tags', sourceId: source.id, targetId: target.id, objects, addedFields: addedFields.map(field => field.propertyId) },
          at,
        );
      })();
    },

    /** 删除标签：从对象上去掉、标签软删除。它带来的字段值保留，撤回后标签和字段一起回来。 */
    deleteTag(idOrName: string): SemanticSchemaChange {
      return createWorkspaceWriteTransaction(db, (): SemanticSchemaChange => {
        const impact = tagImpact(idOrName);
        const at = now();
        const objects = impact.rows.map(row => ({ kind: row.object_kind, id: row.object_id, createdAt: row.created_at }));
        for (const object of objects) {
          deleteObjectTag.run(object.kind, object.id, impact.tag.id);
          bumpObject(object.kind, object.id, at);
        }
        db.prepare('UPDATE semantic_tags SET deleted_at = ? WHERE id = ?').run(at, impact.tag.id);
        return record(
          { kind: 'delete_tag', tag: impact.tag.name, objects: objects.length },
          { kind: 'delete_tag', tagId: impact.tag.id, objects },
          at,
        );
      })();
    },

    /** 删除字段：软删除，从各标签的字段里消失；已存的值不动，撤回后原样显示。 */
    deleteProperty(idOrName: string): SemanticSchemaChange {
      return createWorkspaceWriteTransaction(db, (): SemanticSchemaChange => {
        const property = editableProperty(idOrName);
        const at = now();
        db.prepare('UPDATE semantic_properties SET deleted_at = ? WHERE id = ?').run(at, property.id);
        return record({ kind: 'delete_property', property: property.name }, { kind: 'delete_property', propertyId: property.id }, at);
      })();
    },

    previewPropertyType(idOrName: string, toType: SemanticValueType): SemanticTypeChangePreview {
      return db.transaction(() => typePreview(idOrName, toType).preview).deferred();
    },

    previewProjectPropertyType(id: string, toType: SemanticValueType, projectId: string, numberToText?: SemanticNumberToText) {
      const { preview, impactKey } = typePreview(id, toType, projectId, numberToText);
      if (impactKey === undefined) throw new Error('预览缺少字段影响摘要');
      return { preview, impactKey };
    },

    /** 改类型：能转的换成新类型的值，转不了与变空的清除；原值全部记进这批改动，撤回时恢复。 */
    prepareTypeChange,
    changePropertyType(
      idOrName: string,
      toType: SemanticValueType,
      expectedImpact?: string
    ): SemanticSchemaChange {
      return prepareTypeChange(idOrName, toType, expectedImpact, commit => commit());
    },

    updatePropertyOptions(idOrName: string, input: readonly SemanticOptionInput[]) {
      return updateOptions(idOrName, input).change;
    },
    previewPropertyOptions(idOrName: string, input: readonly SemanticOptionInput[]) {
      return previewInRolledBackTransaction(db, () => updateOptions(idOrName, input).impact);
    },

    /** 最近的改动，新的在前。 */
    listChanges(limit = 50): SemanticSchemaChange[] {
      return listChanges(limit);
    },

    readChange(id: string): SemanticSchemaChange {
      return toChange(readChangeRow(id));
    },

    /** 调用方在同一事务里附上自己的撤回数据；同名键覆盖。 */
    attachToChange(id: string, key: string, value: unknown): void {
      const row = readChangeRow(id);
      const attachments = {
        ...(JSON.parse(row.attachments_json) as Record<string, unknown>),
        [key]: value,
      };
      db.prepare('UPDATE semantic_schema_changes SET attachments_json = ? WHERE id = ?').run(
        JSON.stringify(attachments),
        id
      );
    },

    /** 整批撤回；返回改动与附件，调用方据附件恢复自己的部分。已撤回的报错。 */
    prepareUndo,
    undoChange(id: string): SemanticUndoResult {
      return prepareUndo(id, commit => {
        const change = commit();
        return { change, attachments: change.attachments };
      });
    },

    /** 每个标签带着它的对象数；给管理界面列表用，范围由调用方再按自己的规则筛。 */
    taggedObjects(tagIdOrName: string): SemanticObjectRef[] {
      const tag = context.resolveTag(context.tags(), tagIdOrName);
      return taggedWith.all(tag.id).map(row => ({ kind: row.object_kind, id: row.object_id }));
    },

    /** 填了这个字段的对象。 */
    valuedObjects(propertyIdOrName: string): SemanticObjectRef[] {
      const property = context.resolveProperty(context.properties(), propertyIdOrName);
      return valuedWith.all(property.id).map(row => ({ kind: row.object_kind, id: row.object_id }));
    },
  };
}

export type SqliteSemanticSchemaChanges = ReturnType<typeof createSqliteSemanticSchemaChanges>;
