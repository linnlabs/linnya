import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { DataEntryResultSchema } from '@app/schemas';
import { InboxRuleDetailsSchema, type InboxRule, type InboxWork } from '@app/schemas/inbox';
import type { RegistrationStore, StoredRule } from '../../../application/inbox-automation';

type RuleRow = Pick<InboxRule, 'id' | 'project_id' | 'version' | 'state' | 'created_at'> & {
  spec: string; binding: string | null;
};
type Row = Omit<InboxWork, 'result'> & { ordinal: number; result: string | null };
const selectRule = 'SELECT id,project_id,spec,state,version,binding,created_at FROM inbox_registration_rules';
const selectJob = `SELECT j.*, i.title FROM inbox_registrations j
  JOIN project_inbox i ON i.id = j.item_id AND i.project_id = j.project_id`;
function decodeRule({ spec, binding, ...meta }: RuleRow): StoredRule {
  return { rule: { ...InboxRuleDetailsSchema.parse(JSON.parse(spec)), ...meta }, binding };
}
function decodeJob({ ordinal: _ordinal, result, ...job }: Row): InboxWork {
  return { ...job, result: result ? DataEntryResultSchema.parse(JSON.parse(result)) : null };
}

export function createSqliteRegistrations(db: Database.Database): RegistrationStore {
  function job(project: string, id: string) {
    const row = db.prepare<[string, string], Row>(selectJob + ' WHERE j.project_id = ? AND j.id = ?').get(project, id);
    return row && decodeJob(row);
  }
  return {
    job,
    rule(project, id) {
      const row = db.prepare<[string, string], RuleRow>(selectRule + ' WHERE project_id = ? AND id = ?').get(project, id);
      return row && decodeRule(row);
    },
    create(project_id, spec) {
      const id = randomUUID();
      const created_at = Date.now();
      db.prepare(`INSERT INTO inbox_registration_rules(id,project_id,source,account,spec,state,version,created_at)
        VALUES (?,?,?,?,?,'draft',1,?)`).run(id, project_id, spec.source, spec.account, JSON.stringify(spec), created_at);
      return { ...spec, id, project_id, state: 'draft', version: 1, created_at };
    },
    duplicate(rule, binding) {
      // 接收方允许按名字和编号寻址。对照实际预览的规则，暂停时仍保有排队项，不能被另一条规则抢占。
      return db.prepare<[string,string,string,string,string], RuleRow>(selectRule +
        " WHERE project_id=? AND source=? AND account=? AND binding=? AND state IN ('enabled','paused') AND id<>?")
        .all(rule.project_id, rule.source, rule.account, binding, rule.id)
        .some(row => {
          const other = decodeRule(row).rule;
          return other.plugin_id === rule.plugin_id && other.target_id === rule.target_id;
        });
    },
    change(rule, state, binding) {
      const version = rule.version + 1;
      db.prepare('UPDATE inbox_registration_rules SET state=?, version=?, binding=?, spec=? WHERE project_id=? AND id=?')
        .run(state, version, binding, JSON.stringify(InboxRuleDetailsSchema.strip().parse(rule)), rule.project_id, rule.id);
      if (state === 'removed') {
        db.prepare("UPDATE inbox_registrations SET state='cancelled',updated_at=? WHERE subscription_id=? AND state='queued'")
          .run(Date.now(), rule.id);
      }
      return { ...rule, state, version };
    },
    enqueue(project, item, source, account) {
      const matches = db.prepare<[string,string,string], { id: string }>(
        "SELECT id FROM inbox_registration_rules WHERE project_id=? AND source=? AND account=? AND state='enabled'",
      ).all(project, source, account);
      const now = Date.now();
      for (const match of matches) {
        db.prepare(`INSERT INTO inbox_registrations(id,project_id,subscription_id,item_id,state,attempt,created_at,updated_at)
          VALUES (?,?,?,?,'queued',0,?,?)`).run(randomUUID(), project, match.id, item, now, now);
      }
      return matches.length;
    },
    list({ project_id, item_id, cursor }) {
      const filter = item_id ? ' AND j.item_id=?' : '';
      const params = item_id ? [project_id, item_id] : [project_id];
      const anchor = cursor && db.prepare<string[], { ordinal: number }>(
        'SELECT j.ordinal FROM inbox_registrations j WHERE j.project_id=?' + filter + ' AND j.id=?',
      ).get(...params, cursor);
      if (cursor && !anchor) return { kind: 'error', code: 'invalid_cursor' };
      const rows = db.prepare<(string | number)[], Row>(selectJob + ' WHERE j.project_id=?' + filter +
        (anchor ? ' AND j.ordinal<?' : '') + ' ORDER BY j.ordinal DESC LIMIT 51')
        .all(...params, ...(anchor ? [anchor.ordinal] : []));
      // 原件详情只取涉及该件的规则，空结果无需装载项目全部配置。
      const match = item_id ? ' AND id IN (SELECT subscription_id FROM inbox_registrations WHERE item_id=?)' : '';
      const rules = db.prepare<string[], RuleRow>(selectRule + ' WHERE project_id=?' + match + ' ORDER BY created_at DESC,id')
        .all(...params).map(row => decodeRule(row).rule);
      return { kind: 'list', rules, jobs: rows.slice(0, 50).map(decodeJob), next_cursor: rows.length > 50 ? rows[49].id : null };
    },
    claim() {
      const row = db.prepare<[], Row>(selectJob + `
        JOIN inbox_registration_rules r ON r.id=j.subscription_id
        JOIN projects p ON p.id=j.project_id
        WHERE j.state='queued' AND r.state='enabled' AND p.deleted_at IS NULL ORDER BY j.ordinal LIMIT 1`).get();
      if (!row) return;
      const updated_at = Date.now();
      db.prepare("UPDATE inbox_registrations SET state='running',attempt=attempt+1,updated_at=? WHERE id=?").run(updated_at, row.id);
      return { ...decodeJob(row), state: 'running', attempt: row.attempt+1, updated_at };
    },
    interrupted() {
      return db.prepare<[], Row>(selectJob + ` JOIN projects p ON p.id=j.project_id
        WHERE j.state='running' AND p.deleted_at IS NULL`).all().map(decodeJob);
    },
    save(work, state, result, reason) {
      const updated_at = Date.now();
      db.prepare('UPDATE inbox_registrations SET state=?,result=?,reason=?,updated_at=? WHERE project_id=? AND id=?')
        .run(state, result && JSON.stringify(result), reason, updated_at, work.project_id, work.id);
      return { ...work, state, result, reason, updated_at };
    },
  };
}
