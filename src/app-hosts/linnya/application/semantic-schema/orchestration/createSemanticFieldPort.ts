import { readWorkspaceDocumentMetadata } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createHostSemanticLayer } from './createHostSemanticLayer';
import type Database from 'better-sqlite3';
import type { SemanticSchemaOperation } from '@app/schemas';
import { requireSupportedFieldStorage } from '@app/schemas/semantic-field-values';
import type { SemanticFieldPort } from '@linnya/plugin-host-contract/backend/semanticFields';
import { createSqliteRecordUniquePort, SemanticLayerError, type SemanticPropertyDefinition } from 'src/domains/semantic-layer';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { applySemanticSchemaOperation, withSemanticSchemaOperation, withSemanticSchemaUndo } from './manageSemanticSchema';

function pluginField({localName: _local, ...field}: SemanticPropertyDefinition) {
  return field;
}

/** 标签是工作区级定义。调用方给出项目只界定预览可以展示的值；保存筛选随原改动批次一起提交、撤回。 */
export function createSemanticFieldPort(db: Database.Database, projectId: string, tagId: string): SemanticFieldPort {
  const layer = createHostSemanticLayer(db);
  function tag() {
    const match = layer.listTags().find(item => item.id === tagId);
    if (!match) throw new SemanticLayerError('unknown_tag', '标签不存在');
    return match;
  }
  function requireField(id: string) {
    if (!tag().fields.some(f => f.propertyId === id)) throw new SemanticLayerError('field_not_available', '字段不在当前标签中');
  }
  function apply(operation: Extract<SemanticSchemaOperation, { property: string }>, expectedImpact?: string) {
    requireField(operation.property);
    const change = applySemanticSchemaOperation(db, operation, expectedImpact);
    layer.attachToChange(change.id, 'fieldTagId', tagId);
    return { changeId: change.id };
  }
  const withTypeConfirmation: SemanticFieldPort['withTypeConfirmation'] = (
    fieldId,
    toType,
    confirmation,
    run,
    numberToText,
    targetTagId
  ) => {
    requireField(fieldId);
    const stale = () => ({ kind: 'preview_stale' }) as const;
    if (
      typeof confirmation.impactKey !== 'string' ||
      confirmation.definitionRevision !== layer.readDefinitionRevision()
    )
      return run(stale);
    return withSemanticSchemaOperation(
      db,
      {
        op: 'change_property_type',
        property: fieldId,
        value_type: requireSupportedFieldStorage(toType),
      },
      confirmation.impactKey,
      commit =>
        run(
          createWorkspaceWriteTransaction(db, () => {
            requireField(fieldId);
            if (confirmation.definitionRevision !== layer.readDefinitionRevision()) return stale();
            const change = commit();
            layer.attachToChange(change.id, 'fieldTagId', tagId);
            return { kind: 'changed' as const, changeId: change.id };
          })
        ),
      numberToText,
      targetTagId
    );
  };
  const withUndo: SemanticFieldPort['withUndo'] = (id, run) => {
    function check() {
      tag();
      if (layer.readChange(id).attachments.fieldTagId !== tagId)
        throw new SemanticLayerError('change_not_found', '改动不属于当前标签');
    }
    check();
    return withSemanticSchemaUndo(db, id, commit =>
      run(
        createWorkspaceWriteTransaction(db, () => {
          check();
          return { savedFiltersSkipped: commit().savedFiltersSkipped };
        })
      )
    );
  };
  return {
    bindings: namespace => Object.fromEntries(layer.listBindings(tag().id).filter(item => item.namespace === namespace).map(item => [item.role,item.fieldId])),
    setBindings: (namespace,roles) => layer.setBindings(tagId,namespace,roles),
    list: db.transaction(() => {
      const fields = tag().fields;
      const byId = new Map(layer.listProperties().map(field => [field.id, field]));
      return fields.flatMap(f => byId.get(f.propertyId) ?? []).map(pluginField);
    }).deferred,
    findAvailableCreateName: db.transaction((candidates: readonly string[]) =>
      layer.findAvailablePropertyName(tag().id, candidates)
    ).deferred,
    create: input => pluginField(layer.defineTagProperty(tagId, { ...input, valueType: requireSupportedFieldStorage(input.valueType) })),
    rename: createWorkspaceWriteTransaction(db, (fieldId, name, allowSimilar) =>
      apply({ op: 'rename_property', property: fieldId, name, allow_similar: allowSimilar })),
    remove: createWorkspaceWriteTransaction(db, fieldId => apply({ op: 'delete_property', property: fieldId })),
    updateOptions: createWorkspaceWriteTransaction(db, (fieldId, options) =>
      apply({ op: 'update_options', property: fieldId, options: [...options] })),
    previewType: db.transaction<SemanticFieldPort['previewType']>((fieldId, toType, numberToText) => {
      requireField(fieldId);
      const { preview, impactKey } = layer.previewProjectPropertyType(fieldId, requireSupportedFieldStorage(toType), projectId, numberToText);
      const samples = [...preview.samples.converted, ...preview.samples.failed, ...preview.samples.emptied];
      return { definitionRevision: layer.readDefinitionRevision(), impactKey, affected: preview.total, cleared: preview.failed + preview.emptied,
        samples: samples.flatMap(({ ref, from, to }) => ref.kind === 'conversation' ? [] : [{ object: { kind: ref.kind, id: ref.id }, from, to }]) };
    }).deferred,
    withTypeConfirmation, withUndo,
    confirmType(fieldId, toType, confirmation, numberToText, targetTagId) {
      try {
        return withTypeConfirmation(fieldId, toType, confirmation, commit => commit(), numberToText, targetTagId);
      } catch (error) {
        if (error instanceof SemanticLayerError && error.code==='revision_conflict') return {kind:'preview_stale'};
        throw error;
      }
    },
    undo: id => withUndo(id,commit=>commit()),
  };
}

/** 即使调用方持有旧端口，读键和设置时也以当前项目归属为准。 */
export function createRecordUniquePort(db: Database.Database, projectId: string, containerId: string) {
  return createSqliteRecordUniquePort(db, containerId, () => {
    if (readWorkspaceDocumentMetadata(db, containerId)?.projectId !== projectId)
      throw new SemanticLayerError('object_not_found', '记录容器不可用');
  });
}
