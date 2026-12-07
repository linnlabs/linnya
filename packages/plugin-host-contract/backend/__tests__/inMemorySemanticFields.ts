import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  assertEditedValueCanRevert, assertNewSemanticName, assertNotBuiltinFieldName, cleanSemanticName, editSemanticOptions, keepExistingOptions,
  scheduleSemanticValue, validateRoleBindings, validateRelationTag, normalizeSemanticValue, planSemanticTypeChange, requireSupportedFieldStorage, SemanticLayerError, translateSchemaChangeValue,
  type SemanticCreator, type SemanticPropertyDefinition, type SemanticValue, type SemanticValueType,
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
  changed(cells: readonly CellChange[]): void;
  read(): Iterable<SemanticRecord>;
  visible(row: SemanticRecord): boolean;
  apply(fieldId: string, cells: readonly CellChange[]): void;
}

/** 夹具中每个容器携带指定的标签。字段改动和正常记录读写共用一份行状态。 */
export function createInMemorySemanticFields(tags: readonly TestFieldTag[], rows: Rows, creator: SemanticCreator) {
  const byTag = new Map(tags.map(tag => [tag.id, new Set(tag.containerIds)]));
  const roleMaps = new Map<string, Readonly<Record<string,string>>>();
  const optionCreators = new Map<string, SemanticCreator>();
  function definition(property: SemanticPropertyDefinition) {
    const pairs = property.options.flatMap(option => {
      const who = optionCreators.get(option.id);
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

  function assertName(name: string, id: string, allowSimilar = false) {
    if (name.includes('.')) throw new SemanticLayerError('reserved_name', '字段名不能含点号');
    assertNotBuiltinFieldName(name);
    const others = Array.from(fields.values()).filter(f => !f.deleted && f.property.id !== id).map(f => f.property);
    assertNewSemanticName('property', name, others, allowSimilar);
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
    for (const option of batch.after.property.options) if (!optionCreators.has(option.id)) optionCreators.set(option.id,creator);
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
    function impact(fieldId: string, toType: SemanticValueType) {
      const before = requireField(fieldId);
      const values = valued(fieldId);
      const hash = createHash('sha256').update(JSON.stringify([fieldId, toType]));
      for (const row of values) hash.update(JSON.stringify([row.ref.kind, row.ref.id, row.value]));
      return { before, values, impactKey: hash.digest('hex') };
    }
    function plan(input: ReturnType<typeof impact>, toType: SemanticValueType) {
      const visible = new Set(input.values.filter(row => row.visible).map(row => row.ref.id));
      return planSemanticTypeChange(input.before.property, toType, input.values, [], randomUUID, ref => visible.has(ref.id));
    }
    const bindingKey = (namespace: string) => JSON.stringify([tagId,namespace]);
    return {
      bindings(namespace) {
        requireTag();
        return Object.fromEntries(Object.entries(roleMaps.get(bindingKey(namespace)) ?? {}).filter(([,id]) => !fields.get(id)?.deleted));
      },
      setBindings(namespace,roles) {
        requireTag();
        validateRoleBindings(namespace,roles,new Set(this.list().map(field => field.id)));
        const key = bindingKey(namespace);
        if (!Object.keys(roles).length && !Object.keys(roleMaps.get(key) ?? {}).length) return;
        roleMaps.set(key,{...roles});
        revision++;
        rows.changed([]);
      },
      list() {
        requireTag();
        return Array.from(fields.values()).filter(f => !f.deleted && f.tagId === tagId).map(f => definition(f.property));
      },
      create(input) {
        requireTag();
        const id = randomUUID();
        const name = cleanSemanticName(input.name);
        assertName(name, id, input.allowSimilar);
        const valueType = requireSupportedFieldStorage(input.valueType);
        validateRelationTag(valueType,input.targetTagId,id => byTag.has(id));
        const property = { id, name, valueType, createdBy:creator,...(input.targetTagId ? {targetTagId:input.targetTagId} : {}), ownerPluginId: null, createdAt: Date.now(),
          options: editSemanticOptions(valueType, [], input.options ?? [], randomUUID) };
        fields.set(id, { tagId, property, deleted: false });
        revision++;
        for (const option of property.options) optionCreators.set(option.id,creator);
        rows.changed([]);
        return definition(property);
      },
      rename(fieldId, rawName, allowSimilar) {
        const before = requireField(fieldId);
        const name = cleanSemanticName(rawName);
        if (name === before.property.name) throw new SemanticLayerError('invalid_definition', '新名称与原名称相同');
        assertName(name, fieldId, allowSimilar);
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
      previewType(fieldId, storage) {
        const toType = requireSupportedFieldStorage(storage);
        const input = impact(fieldId, toType);
        const { preview } = plan(input, toType);
        const samples = [...preview.samples.converted, ...preview.samples.failed, ...preview.samples.emptied];
        return { definitionRevision: revision, impactKey: input.impactKey, affected: preview.total, cleared: preview.failed + preview.emptied,
          samples: samples.map(({ ref, from, to }) => ({ object: ref, from, to })) };
      },
      confirmType(fieldId, storage, confirmation) {
        if (confirmation.definitionRevision !== revision) return { kind: 'preview_stale' };
        const toType = requireSupportedFieldStorage(storage);
        const input = impact(fieldId, toType);
        if (input.impactKey !== confirmation.impactKey) return { kind: 'preview_stale' };
        const { preview, outcomes } = plan(input, toType);
        const after = { ...input.before, property: { ...input.before.property, valueType: toType, options: preview.toOptions } };
        const cells = outcomes.map(({ row, outcome }) => ({ id: row.ref.id, before: row.value, after: outcome.kind === 'converted' ? outcome.value : undefined }));
        return { kind: 'changed', ...publish({ kind: 'change_property_type', before: input.before, after, cells }) };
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
          assertName(batch.before.property.name, fieldId, true);
          property = { ...property, name: batch.before.property.name };
        } else {
          if (property.valueType !== batch.after.property.valueType || !isDeepStrictEqual(property.options, batch.after.property.options)) throw conflict();
          property = { ...property, valueType: batch.before.property.valueType, options: batch.before.property.options };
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
  return { port, property: (id: string) => { const entry = fields.get(id); return entry && !entry.deleted ? entry.property : undefined; }, revision: () => revision, available,
    targetTag: (id: string) => fields.get(id)?.property.targetTagId,
    hasTag: (id: string,container: string) => byTag.get(id)?.has(container) === true,
    normalize(id: string, value: SemanticRecordValue | null) {
      const field = fields.get(id);
      return scheduleSemanticValue(field ? normalizeSemanticValue(field.property,value) : value ?? undefined,Date.now());
    },
  };
}
