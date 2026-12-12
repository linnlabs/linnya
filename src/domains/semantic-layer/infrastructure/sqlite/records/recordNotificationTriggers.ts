import { RECORD_NOTIFICATION_ROW_LIMIT } from '@app/schemas/semantic-field-values';

export interface RecordDocumentChangeSource {
  projects: string;
  lifecycle: readonly {
    name: string;
    on: string;
    condition: string;
    project: string;
    document: string;
    type: string;
  }[];
}

/** 候选与业务数据同事务；来源文档在删除后已不能按 ID 查询，必须当场取得项目。 */
export function recordNotificationTriggers(documents: RecordDocumentChangeSource) {
  const triggers: string[] = [];
  function on(name: string, event: string, select: string, condition = '1') {
    triggers.push(`CREATE TEMP TRIGGER record_notice_${name} ${event}
      WHEN record_notice_enabled() AND (${condition}) BEGIN
        INSERT INTO record_notice_facts(batch, project, container, row_id, node_type) ${select} ON CONFLICT DO NOTHING;
      END`);
  }
  function row(id: string, whole = false) {
    return `SELECT record_notice_batch(), n.project_id, r.container_id, ${whole ? "''" : 'r.id'}, ''
      FROM semantic_records r JOIN (${documents.projects}) n ON n.id=r.container_id WHERE r.id=${id}`;
  }
  on(
    'content',
    'AFTER UPDATE OF changed_revision ON main.semantic_records',
    row('NEW.id'),
    'NEW.changed_revision<>OLD.changed_revision'
  );
  on(
    'move',
    'AFTER UPDATE OF position_key ON main.semantic_records',
    row('NEW.id', true),
    'NEW.position_key<>OLD.position_key'
  );
  on(
    'trash',
    'AFTER UPDATE OF deleted_at ON main.semantic_records',
    row('NEW.id', true),
    'NEW.deleted_at IS NOT OLD.deleted_at'
  );
  on('purge', 'BEFORE DELETE ON main.semantic_records', row('OLD.id', true));
  for (const event of ['INSERT', 'UPDATE']) {
    for (const table of ['semantic_record_cell_sources', 'semantic_record_activity']) {
      on(`${table}_${event}`, `AFTER ${event} ON main.${table}`, row('NEW.record_id'), "NOT EXISTS(SELECT 1 FROM semantic_retype_publications WHERE state='publishing')");
    }
    on(
      `definitions_${event}`,
      `AFTER ${event} ON main.semantic_record_definition_clock`,
      "SELECT record_notice_batch(),'','','','' WHERE 1"
    );
  }
  for (const event of documents.lifecycle) {
    on(
      `container_${event.name}`,
      event.on,
      `SELECT record_notice_batch(),${event.project},${event.document},'',${event.type}
      WHERE ${event.project} IS NOT NULL`,
      event.condition
    );
  }
  // 整列改型可能一次触及所有行。临时表也按上限收口，避免把所有身份搬到 JS 再丢弃。
  const sameContainer = 'batch=NEW.batch AND project=NEW.project AND container=NEW.container';
  triggers.push(`CREATE TEMP TRIGGER record_notice_overflow AFTER INSERT ON record_notice_facts
    WHEN NEW.row_id<>'' AND (EXISTS(SELECT 1 FROM record_notice_facts WHERE ${sameContainer} AND row_id='') OR
      EXISTS(SELECT 1 FROM record_notice_facts WHERE ${sameContainer} LIMIT 1 OFFSET ${RECORD_NOTIFICATION_ROW_LIMIT})) BEGIN
      INSERT INTO record_notice_facts VALUES(NEW.batch, NEW.project, NEW.container, '', '') ON CONFLICT DO NOTHING;
      DELETE FROM record_notice_facts WHERE ${sameContainer} AND row_id<>'';
    END`);
  return triggers;
}
