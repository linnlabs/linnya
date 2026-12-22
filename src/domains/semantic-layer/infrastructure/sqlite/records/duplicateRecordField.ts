import type Database from 'better-sqlite3';
import {
  assertNewSemanticName,
  duplicateFieldValue,
  SemanticLayerError,
} from '@app/schemas/semantic-field-values';
import type { SemanticRecordPort } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createSqliteActionLedger, currentActionActor } from '../../../../action-ledger';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';
import { propertyNamePeers } from '../propertyNamePeers';
import { createDuplicatedFieldPageWriter } from './storeDuplicatedFieldPage';
import { isDocumentRecordTag } from './documentRecordTags';
import { callingConversation, createRecordActivity } from './recordActivity';
import { readSemanticValueRows } from './referenceValues';
import { createSemanticActorReader } from '../semanticObjectStorage';
import { readGeneratedFields } from './recordGeneratedFields';
import { initializeGeneratedField, stampValues } from './recordSystemFields';

export function createRecordFieldDuplicator(
  db: Database.Database,
  projectId: string,
  layer: SqliteSemanticLayer,
  access: RecordContainerAccess & { tagIds(containerId: string): readonly string[] }
): SemanticRecordPort['duplicateField'] {
  return createWorkspaceWriteTransaction(
    db,
    ({ containerId, tagId, fieldId, name, allowSimilar }) => {
      const doc = access.documents.read(containerId);
      if (
        !doc ||
        doc.deletedAt !== null ||
        doc.projectId !== projectId ||
        !access.acceptsRecords(doc.nodeType)
      )
        throw new SemanticLayerError('object_not_found', '记录容器不可用');
      const member = layer
        .listTags()
        .find(tag => tag.id === tagId)
        ?.fields.find(field => field.propertyId === fieldId);
      const source = layer.listProperties().find(field => field.id === fieldId);
      if (!member || !source || !access.tagIds(containerId).includes(tagId))
        throw new SemanticLayerError('field_not_available', '字段不在容器的活动标签中');
      // 副本的名字本来就与来源相似。其他字段仍须确认，建定义时再次检查所有精确重名。
      const peers = propertyNamePeers(db, null, tagId, isDocumentRecordTag(db, tagId));
      assertNewSemanticName(
        'property',
        name,
        peers.filter(field => field.id !== fieldId),
        allowSimilar === true
      );
      const destination = layer.defineTagProperty(tagId, {
        name,
        valueType: source.valueType,
        targetTagId: source.targetTagId,
        options: source.options.map(({ name, color, category }) => ({ name, color, category })),
        allowSimilar: true,
      });
      // 系统列的值不照抄。编号副本按表里的手动行序从 1 重编，之后两列各自取下一个号；
      // 时间和执行者按建列时的规则重新补。都不是谁写的内容，所以不记行级改动。
      if (source.generated) {
        initializeGeneratedField(db, tagId, destination.id, source.generated, Date.now(), 'position');
        return destination.id;
      }
      const copy = duplicateFieldValue(source, destination);
      if (member.defaultValue !== undefined)
        db.prepare(
          'UPDATE semantic_tag_fields SET default_json=? WHERE tag_id=? AND property_id=?'
        ).run(JSON.stringify(copy(member.defaultValue)), tagId, destination.id);
      // 身份一次选定，内容按页读取；更新同一行的版本不会使下一页漏行。整次只提交一个外层事务。
      const ids = db
        .prepare<[string, string, string], { id: string }>(
          `SELECT r.id FROM semantic_records r
      JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id
      JOIN semantic_object_tags t ON t.object_kind='record' AND t.object_id=r.id AND t.tag_id=?
      WHERE r.container_id=? AND r.deleted_at IS NULL AND json_type(v.property_values,?) IS NOT NULL`
        )
        .all(tagId, containerId, '$.' + JSON.stringify(fieldId));
      const page = db.prepare<
        [string],
        { id: string; revision: number; property_values: string; tags: string }
      >(`SELECT v.object_id AS id,v.revision,json(v.property_values) AS property_values,
      (SELECT json_group_array(tag_id ORDER BY created_at,tag_id) FROM semantic_object_tags WHERE object_kind='record' AND object_id=v.object_id) AS tags
      FROM json_each(?) p CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.value`);
      const actor = currentActionActor() ?? { kind: 'user' };
      const conversation = callingConversation();
      const activity = createRecordActivity(db);
      const ledger = createSqliteActionLedger(db);
      const at = Date.now();
      // 副本给每行写了新内容，逐行入账，所以也算修改过这些行。
      const stamp = stampValues(
        readGeneratedFields(db, containerId),
        { at, by: createSemanticActorReader(db)() },
        false
      );
      const storePage = createDuplicatedFieldPageWriter(
        db,
        destination.id,
        fieldId,
        source.valueType,
        at,
        stamp
      );
      for (let offset = 0; offset < ids.length; offset += 512) {
        const rows = page.all(JSON.stringify(ids.slice(offset, offset + 512).map(row => row.id)));
        const changes = readSemanticValueRows(db, 'record', rows).map(({ row, values }) => {
          if (activity.revoked(row.id, conversation))
            throw new SemanticLayerError('claim_revoked', '该对话对记录的领取已被用户收回');
          if (conversation) activity.touch(row.id, at);
          const value = copy(values[fieldId]);
          return {
            id: row.id,
            revision: row.revision + 1,
            tags: row.tags,
            value,
            values: { ...values, ...stamp, [destination.id]: value },
          };
        });
        storePage(changes);
        ledger.recordRecordActions(
          actor,
          changes.map(row => ({
            action: 'set_props',
            part: 'properties',
            projectId,
            documentId: containerId,
            documentType: doc.nodeType,
            recordId: row.id,
            fieldIds: [destination.id],
            beforeRef: String(row.revision - 1),
            afterRef: String(row.revision),
          }))
        );
      }
      return destination.id;
    }
  );
}
