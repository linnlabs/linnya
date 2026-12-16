import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  assertEditedValueCanRevert, assertNewSemanticName, assertNotBuiltinFieldName, cleanNewSemanticPropertyName,
  cleanSemanticName, editSemanticOptions, findAvailableSemanticPropertyName, keepExistingOptions,
  scheduleSemanticValue, validateRoleBindings, validateRelationTag, normalizeSemanticValue, planSemanticTypeChange, requireSupportedFieldStorage, SemanticLayerError, translateSchemaChangeValue,
  type SemanticCreator, type SemanticNumberToText, type SemanticPropertyDefinition, type SemanticValue, type SemanticValueType,
} from '@app/schemas/semantic-field-values';
import type { SemanticFieldPort } from '../semanticFields.ts';
import type { SemanticRecord, SemanticRecordValue } from '../semanticRecords.ts';

export interface TestFieldTag { readonly id: string; readonly containerIds: readonly string[] }
interface FieldState { tagId: string; property: SemanticPropertyDefinition; deleted: boolean }
interface CellChange { id: string; before: SemanticValue | undefined; after: SemanticValue | undefined }
interface Batch {
  kind: 'rename' | 'remove' | 'change_property_type' | 'update_options';
  before: FieldState; after: FieldState; cells: readonly CellChange[];
}
interface Rows {
  initializeSequence(containerId: string, fieldId: string, last: number): void;
  changed(cells: readonly CellChange[]): void;
  read(): Iterable<SemanticRecord>;
  visible(row: SemanticRecord): boolean;
  apply(fieldId: string, cells: readonly CellChange[]): void;
}

/** 夹具中每个容器携带指定的标签。字段改动和正常记录读写共用一份行状态。 */
export function createInMemorySemanticFields(tags: readonly TestFieldTag[], ownedTagIds: Iterable<string>, rows: Rows, creator: SemanticCreator) {
  const byTag = new Map(tags.map(tag => [tag.id, new Set(tag.containerIds)]));
  const localTags = new Set(ownedTagIds);
  const copiedLayoutTags = new Map<string,string>();
  const roleMaps = new Map<string, Map<string, Readonly<Record<string,string>>>>();
  const optionCreators = new Map<string, SemanticCreator>();
  function definition(property: SemanticPropertyDefinition) {
    const pairs = property.options.flatMap(option => {
      const who = optionCreators.get(JSON.stringify([property.id,option.id]));
      return who ? [[option.id, who] as const] : [];
    });
    const {targetTagId, ...field} = property;
    return structuredClone({...field,...(targetTagId && field.valueType === 'object_refs' ? {targetTagId} : {}),
      ...(pairs.length ? {optionCreators:Object.fromEntries(pairs)} : {})});
  }
  const fields = new Map<string, FieldState>();
  const changes = new Map<string, Batch>();
  const undone = new Set<string>();
  let revision = 0;

  function namePeers(id: string | null, tagId: string) {
    const local = localTags.has(tagId);
    return Array.from(fields.values()).filter(f => !f.deleted && f.property.id !== id &&
      (f.tagId === tagId || (!local && !localTags.has(f.tagId)))).map(f => f.property);
  }
  function assertName(name: string, id: string, tagId: string, allowSimilar = false) {
    if (name.includes('.')) throw new SemanticLayerError('reserved_name', '字段名不能含点号');
    assertNotBuiltinFieldName(name);
    assertNewSemanticName('property', name, namePeers(id, tagId), allowSimilar);
  }
  function valued(fieldId: string) {
    return Array.from(rows.read()).flatMap(row => {
      const value = row.values[fieldId];
      if (value === undefined) return [];
      return [{ ref: { kind: 'record' as const, id: row.id }, value, visible: rows.visible(row) && !row.inTrash }];
    });
  }
  function publish(batch: Batch) {
    const changeId = randomUUID();
    for (const option of batch.after.property.options) {
      const key = JSON.stringify([batch.after.property.id,option.id]);
      if (!optionCreators.has(key)) optionCreators.set(key,creator);
    }
    fields.set(batch.after.property.id, batch.after);
    rows.apply(batch.after.property.id, batch.cells);
    changes.set(changeId, batch);
    revision++;
    rows.changed(batch.cells);
    return { changeId };
  }
  function port(tagId: string): SemanticFieldPort {
    const requireTag = () => {
      if (!byTag.has(tagId)) throw new SemanticLayerError('unknown_tag', '标签不存在');
    };
    function requireField(id: string) {
      requireTag();
      const state = fields.get(id);
      if (!state || state.deleted || state.tagId !== tagId) throw new SemanticLayerError('field_not_available', '字段不在当前标签中');
      return state;
    }
    function plan(fieldId: string, toType: SemanticValueType, numberToText?: SemanticNumberToText) {
      const before = requireField(fieldId);
      if (before.property.generated) throw new SemanticLayerError('readonly_property', '自动编号字段不能改型');
      const values = valued(fieldId);
      const visible = new Set(values.filter(row => row.visible).map(row => row.ref.id));
      const { preview, outcomes } = planSemanticTypeChange(
        before.property, toType, values, [], randomUUID, ref => visible.has(ref.id), numberToText
      );
      const hash = createHash('sha256').update(JSON.stringify([fieldId, toType]));
      for (const {row, outcome} of outcomes) {
        hash.update(JSON.stringify([row.ref.kind, row.ref.id, row.value]));
        if (toType === 'text' && typeof row.value === 'number') hash.update(JSON.stringify(outcome));
      }
      return { before, preview, outcomes, impactKey: hash.digest('hex') };
    }

    return {
      bindings(namespace) {
        requireTag();
        return Object.fromEntries(Object.entries(roleMaps.get(tagId)?.get(namespace) ?? {}).filter(([,id]) => !fields.get(id)?.deleted));
      },
      setBindings(namespace,roles) {
        requireTag();
        validateRoleBindings(namespace,roles,new Set(this.list().map(field => field.id)));
        const namespaces = roleMaps.get(tagId) ?? new Map<string, Readonly<Record<string,string>>>();
        if (!Object.keys(roles).length && !Object.keys(namespaces.get(namespace) ?? {}).length) return;
        namespaces.set(namespace,{...roles});
        roleMaps.set(tagId, namespaces);
        revision++;
        rows.changed([]);
      },
      list() {
        requireTag();
        return Array.from(fields.values()).filter(f => !f.deleted && f.tagId === tagId).map(f => definition(f.property));
      },
      findAvailableCreateName(candidates) {
        requireTag();
        return findAvailableSemanticPropertyName(candidates, namePeers(null, tagId));
      },
      create(input) {
        requireTag();
        const id = randomUUID();
        const name = cleanNewSemanticPropertyName(input.name);
        assertNewSemanticName('property', name, namePeers(null, tagId), input.allowSimilar === true);
        const valueType = requireSupportedFieldStorage(input.valueType);
        validateRelationTag(valueType,input.targetTagId,id => byTag.has(id));
        const container = byTag.get(tagId)?.values().next().value;
        if (input.generated && (valueType !== 'number' || !container || !localTags.has(tagId)))
          throw new SemanticLayerError('invalid_definition', '自动编号需要容器专属标签的数字字段');
        const property = { id, name, valueType, ...(input.generated ? {generated:input.generated} : {}), createdBy:creator,...(input.targetTagId ? {targetTagId:input.targetTagId} : {}), ownerPluginId: null, createdAt: Date.now(),
          options: editSemanticOptions(valueType, [], input.options ?? [], randomUUID) };
        fields.set(id, { tagId, property, deleted: false });
        if (input.generated && container) {
          const existing = [...rows.read()].filter(row => row.containerId === container);
          const cells = existing.map((row,index) => ({ id:row.id, before:undefined, after:index+1 }));
          rows.apply(id,cells);
          rows.initializeSequence(container,id,cells.length);
        }
        revision++;
        for (const option of property.options) optionCreators.set(JSON.stringify([id,option.id]),creator);
        rows.changed([]);
        return definition(property);
      },
      rename(fieldId, rawName, allowSimilar) {
        const before = requireField(fieldId);
        const name = cleanSemanticName(rawName);
        if (name === before.property.name) throw new SemanticLayerError('invalid_definition', '新名称与原名称相同');
        assertName(name, fieldId, tagId, allowSimilar);
        return publish({ kind: 'rename', before, after: { ...before, property: { ...before.property, name } }, cells: [] });
      },
      remove(fieldId) {
        const before = requireField(fieldId);
        return publish({ kind: 'remove', before, after: { ...before, deleted: true }, cells: [] });
      },
      updateOptions(fieldId, input) {
        const before = requireField(fieldId);
        if (!['select', 'multi_select'].includes(before.property.valueType)) throw new SemanticLayerError('invalid_definition', '此字段没有选项');
        const options = editSemanticOptions(before.property.valueType, before.property.options, input, randomUUID);
        const property = { ...before.property, options };
        const cells = valued(fieldId).flatMap(row => {
          const after = keepExistingOptions(property, row.value);
          return isDeepStrictEqual(after, row.value) ? [] : [{ id: row.ref.id, before: row.value, after }];
        });
        return publish({ kind: 'update_options', before, after: { ...before, property }, cells });
      },
      previewType(fieldId, storage, numberToText) {
        const toType = requireSupportedFieldStorage(storage);
        const { preview, impactKey } = plan(fieldId, toType, numberToText);
        const samples = [...preview.samples.converted, ...preview.samples.failed, ...preview.samples.emptied];
        return { definitionRevision: revision, impactKey, affected: preview.total, cleared: preview.failed + preview.emptied,
          samples: samples.map(({ ref, from, to }) => ({ object: ref, from, to })) };
      },
      withTypeConfirmation(field, storage, confirmation, run, numberToText, targetTagId) {
        return run(() => this.confirmType(field, storage, confirmation, numberToText, targetTagId));
      },
      withUndo(id,run) { return run(() => this.undo(id)); },
      confirmType(fieldId, storage, confirmation, numberToText, targetTagId) {
        if (confirmation.definitionRevision !== revision) return { kind: 'preview_stale' };
        const toType = requireSupportedFieldStorage(storage);
        validateRelationTag(toType, targetTagId, id => byTag.has(id));
        const { before, preview, outcomes, impactKey } = plan(fieldId, toType, numberToText);
        if (impactKey !== confirmation.impactKey) return { kind: 'preview_stale' };
        // 与 Host 相同：改成关系时换成调用方给的目标（省略即不限），离开关系时不再带原目标。
        const after = { ...before, property: { ...before.property, valueType: toType, options: preview.toOptions, targetTagId } };
        const cells = outcomes.map(({ row, outcome }) => ({ id: row.ref.id, before: row.value, after: outcome.kind === 'converted' ? outcome.value : undefined }));
        return { kind: 'changed', ...publish({ kind: 'change_property_type', before, after, cells }) };
      },
      undo(changeId) {
        const batch = changes.get(changeId);
        if (!batch || batch.before.tagId !== tagId) throw new SemanticLayerError('change_not_found', '改动不属于当前标签');
        if (undone.has(changeId)) throw new SemanticLayerError('already_undone', '改动已经撤回');
        const fieldId = batch.before.property.id;
        const current = fields.get(fieldId);
        const conflict = () => new SemanticLayerError('undo_conflict', '字段后来又有改动，先处理再撤回');
        if (!current || current.deleted !== batch.after.deleted) throw conflict();
        let property = current.property;
        const cells: CellChange[] = [];
        if (batch.kind === 'rename' || batch.kind === 'remove') {
          if (property.name !== batch.after.property.name) throw conflict();
          assertName(batch.before.property.name, fieldId, tagId, true);
          property = { ...property, name: batch.before.property.name };
        } else {
          if (property.valueType !== batch.after.property.valueType || !isDeepStrictEqual(property.options, batch.after.property.options)) throw conflict();
          const { valueType, options, targetTagId } = batch.before.property;
          property = { ...property, valueType, options, targetTagId };
          const previous = new Map(batch.cells.map(cell => [cell.id, cell]));
          for (const row of rows.read()) {
            const old = previous.get(row.id);
            const value = row.values[fieldId];
            if (old && isDeepStrictEqual(value, old.after)) cells.push({ id: row.id, before: old.after, after: old.before });
            else if (value !== undefined) {
              const after = translateSchemaChangeValue(batch.kind, value, current.property, property);
              if (old) assertEditedValueCanRevert(property.name, row.id, value, after);
              if (!isDeepStrictEqual(value, after)) cells.push({ id: row.id, before: value, after });
            }
          }
        }
        rows.apply(fieldId, cells);
        fields.set(fieldId, { ...current, property, deleted: false });
        undone.add(changeId);
        revision++;
        rows.changed(cells);
        return { savedFiltersSkipped: 0 };
      },
    };
  }
  function available(fieldId: string, containerId: string) {
    const field = fields.get(fieldId);
    return !field || (!field.deleted && byTag.get(field.tagId)?.has(containerId) === true);
  }
  function copyTag(from: string, to: string, container: string, sourceContainer: string) {
    const ids = new Map<string,string>();
    const memberTags = [from, ...Array.from(byTag.keys()).filter(tag => tag !== from && byTag.get(tag)?.has(sourceContainer))];
    const tags = new Map(memberTags.map(tag => [tag,tag === from ? to : randomUUID()]));
    const localTargets = new Map([...tags].filter(([tag]) => tag === from || copiedLayoutTags.has(tag)));
    for (const [tag,local] of tags) {
      byTag.set(local,new Set([container]));
      localTags.add(local);
      if (tag !== from) copiedLayoutTags.set(local,copiedLayoutTags.get(tag) ?? tag);
      for (const field of port(tag).list()) {
        const state = fields.get(field.id);
        if (!state) continue;
        const id = randomUUID();
        ids.set(field.id,id);
        const target = state.property.targetTagId;
        const property = {...structuredClone(state.property),id,
          ...(target ? {targetTagId:localTargets.get(target) ?? target} : {})};
        fields.set(id,{tagId:local,property,deleted:false});
        for (const [option,who] of Object.entries(field.optionCreators ?? {})) optionCreators.set(JSON.stringify([id,option]),who);
      }
      const roles = new Map<string,Readonly<Record<string,string>>>();
      for (const [namespace,bindings] of roleMaps.get(tag) ?? []) {
        roles.set(namespace,Object.fromEntries(Object.entries(bindings).flatMap(([role,field]) => {
          const id = ids.get(field);
          return id ? [[role,id]] : [];
        })));
      }
      roleMaps.set(local,roles);
    }
    revision++;
    return ids;
  }
  function textFields(container: string) {
    return [...byTag].flatMap(([id,containers]) => containers.has(container) ? port(id).list().filter(f => f.valueType === 'text' || f.valueType === 'url').map(f => f.id) : []);
  }
  function markSequence(id: string) {
    const entry = fields.get(id);
    if (!entry) throw new Error('复制的编号字段不存在');
    fields.set(id,{...entry,property:{...entry.property,generated:'sequence'}});
  }
  return { port, markSequence, assertName, copyTag, textFields, property: (id: string) => { const entry = fields.get(id); return entry && !entry.deleted ? entry.property : undefined; }, revision: () => revision, available,
    targetTag: (id: string) => fields.get(id)?.property.targetTagId,
    hasTag: (id: string,container: string) => byTag.get(id)?.has(container) === true || Array.from(copiedLayoutTags).some(([local,layout]) => layout === id && byTag.get(local)?.has(container)),
    normalize(id: string, value: SemanticRecordValue | null) {
      const field = fields.get(id);
      return scheduleSemanticValue(field ? normalizeSemanticValue(field.property,value) : value ?? undefined,Date.now());
    },
  };
}
