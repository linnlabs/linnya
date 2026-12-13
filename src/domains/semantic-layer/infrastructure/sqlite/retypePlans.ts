import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  scanSemanticTypeChange,
  type ConversionOutcome,
  type SemanticNumberToText,
  assertEditedValueCanRevert,
  translateSchemaChangeValue,
  reconstructLegacySchemaChangeValue,
} from '@app/schemas/semantic-field-values';
import {
  SemanticLayerError,
  type SemanticDocumentPort,
  type SemanticObjectRef,
  type SemanticPropertyDefinition,
  type SemanticValue,
  type SemanticValueType,
} from '../../definitions/semanticLayer';
import type { UndoData } from '../../features/schema-changes/definitions/semanticChangeUndo';
import { createRetypeStage, hydrateRetypePage } from './retypeStage';

function retypeDigest(field: string, to: SemanticValueType) {
  const digest = createHash('sha256').update(JSON.stringify([field, to]));
  return {
    add({ ref, value }: { ref: SemanticObjectRef; value: SemanticValue }, outcome: ConversionOutcome) {
      digest.update(JSON.stringify([ref.kind, ref.id, value]));
      // 同一个数字在两张表上可能有不同的显示。确认必须绑定实际写入的文字，包括样例以外的值。
      if (to === 'text' && typeof value === 'number') digest.update(JSON.stringify(outcome));
    },
    key: () => digest.digest('hex'),
  };
}

export function readRetypePreview(
  db: Database.Database,
  documents: SemanticDocumentPort,
  property: SemanticPropertyDefinition,
  toType: SemanticValueType,
  defaults: SemanticValue[],
  newId: () => string,
  projectId?: string,
  numberToText?: SemanticNumberToText
) {
  const path = '$.' + JSON.stringify(property.id);
  // -> 返回 JSON 文本，保留布尔、数组和数字；仅引用格的 JSON null 需要从边表还原。
  type Cell = { kind: SemanticObjectRef['kind']; id: string; before: string };
  const cells = db.prepare<[string, string], Cell>(`
      SELECT object_kind AS kind,object_id AS id,property_values -> ? AS before FROM semantic_object_values
      WHERE json_type(property_values,?) IS NOT NULL ORDER BY updated_at,object_id,object_kind`);
  function* populated(page: Cell[]) {
    for (const { ref, value } of hydrateRetypePage(db, property.id, page)) {
      if (value === undefined) throw new Error('改型预览缺少已填值');
      yield { ref, value };
    }
  }
  function* rows() {
    let page: Cell[] = [];
    for (const cell of cells.iterate(path, path)) {
      page.push(cell);
      if (page.length === 512) {
        yield* populated(page);
        page = [];
      }
    }
    yield* populated(page);
  }
  const digest = projectId === undefined ? null : retypeDigest(property.id, toType);
  const container = db.prepare<[string], { container_id: string }>(
    'SELECT container_id FROM semantic_records WHERE id=? AND deleted_at IS NULL'
  );
  const visibleField = db.prepare(`SELECT 1 FROM semantic_object_tags ot
      JOIN semantic_tag_fields f ON f.tag_id=ot.tag_id AND f.property_id=? JOIN semantic_tags t ON t.id=f.tag_id AND t.deleted_at IS NULL
      WHERE ot.object_kind=? AND ot.object_id=? LIMIT 1`);
  const visible = (ref: SemanticObjectRef) => {
    if (projectId === undefined) return true;
    const documentId =
      ref.kind === 'record'
        ? container.get(ref.id)?.container_id
        : ref.kind === 'document'
          ? ref.id
          : undefined;
    const document = documentId === undefined ? null : documents.read(documentId);
    return (
      document?.projectId === projectId &&
      document.deletedAt === null &&
      Boolean(visibleField.get(property.id, ref.kind, ref.id))
    );
  };
  const preview = scanSemanticTypeChange(
    property, toType, rows, defaults, newId, visible, digest?.add, numberToText
  );
  return { preview, impactKey: digest?.key() };
}

export function planRetypeValues(
  db: Database.Database,
  property: SemanticPropertyDefinition,
  toType: SemanticValueType,
  defaults: SemanticValue[],
  newId: () => string,
  expectedImpact?: string,
  numberToText?: SemanticNumberToText
) {
  const ordered = expectedImpact !== undefined || toType === 'select' || toType === 'multi_select';
  const stage = createRetypeStage(db, property.id, ordered);
  const digest = expectedImpact === undefined ? null : retypeDigest(property.id, toType);
  function* rows() {
    for (const { ref, item, value } of stage.rows()) {
      if (value === undefined) throw new Error('改型计划缺少原值');
      yield { ref: { ...ref, seq: item.seq }, value };
    }
  }
  const preview = scanSemanticTypeChange(
    property,
    toType,
    rows,
    defaults,
    newId,
    () => true,
    (row, outcome) => {
      digest?.add(row, outcome);
      stage.put(row.ref.seq, row.value, outcome.kind === 'converted' ? outcome.value : undefined);
    },
    numberToText
  );
  if (digest && digest.key() !== expectedImpact)
    throw new SemanticLayerError('revision_conflict', '这一列的值已变化，请重新预览');
  return { stage, preview };
}

export function planRestoredValues(
  db: Database.Database,
  id: string,
  undo: Extract<UndoData, { kind: 'change_property_type' }>,
  property: SemanticPropertyDefinition,
  reverted: SemanticPropertyDefinition
) {
  const revert = (value: SemanticValue) =>
    translateSchemaChangeValue(undo.kind, value, property, reverted);
  const stage = createRetypeStage(db, property.id, false, { id, historyToken: undo.historyToken });
  const skip = db.prepare('UPDATE retype_stage.cells SET apply_cell=0 WHERE seq=?');
  const adjust = db.prepare('UPDATE retype_stage.cells SET adjusted=1 WHERE seq=?');
  for (const { item, value } of stage.rows()) {
    if (item.original !== null) {
      const original: SemanticValue = JSON.parse(item.original);
      const expected =
        item.expected === null
          ? reconstructLegacySchemaChangeValue(undo.kind, original, reverted, property)
          : (JSON.parse(item.expected) ?? undefined);
      if (JSON.stringify(value) === JSON.stringify(expected)) {
        stage.put(item.seq, value, original);
        continue;
      }
      if (value !== undefined)
        assertEditedValueCanRevert(property.name, item.id, value, revert(value));
    }
    const after = value === undefined ? undefined : revert(value);
    if (JSON.stringify(value) === JSON.stringify(after)) {
      stage.put(item.seq, value, after);
      skip.run(item.seq);
    } else {
      stage.put(item.seq, value, after);
      adjust.run(item.seq);
    }
  }
  return { stage, revert };
}
