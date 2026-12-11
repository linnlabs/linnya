import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { configureSqliteConnection } from 'src/infra/sqlite/connectionOnly';
import { createHostSemanticLayer, createSemanticFieldPort } from '../index';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  PROJECT_SAVED_FILTER_DEFINITION_VERSION,
  SemanticSchemaManageResultSchema,
  type ProjectSavedFilterDefinition,
  type SemanticSchemaManageRequest,
  type SemanticSchemaManageResult,
  type SemanticSchemaOperation,
} from '@app/schemas';
import { createProjectLifecycle } from 'src/domains/projects';
import { withActionActor, type ActionRunActor } from 'src/domains/action-ledger';
import { createSqliteSemanticLayer } from 'src/domains/semantic-layer';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createSqliteSavedFilterStore } from '../../../adapters/persistence/saved-filters';
import { manageSemanticSchema } from '../orchestration/manageSemanticSchema';

let database: DatabaseService;
let workspace: WorkspaceService;
let now: number;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 10));
  database = new DatabaseService(':memory:');
  database.initialize();
  workspace = new WorkspaceService(database.getDb());
});

afterEach(() => {
  database.close();
  vi.restoreAllMocks();
});

function definition(patch: Partial<ProjectSavedFilterDefinition> = {}): ProjectSavedFilterDefinition {
  return {
    version: PROJECT_SAVED_FILTER_DEFINITION_VERSION,
    node_type: null, modified: 'any', location: null, tags: [], where: [], sort: null,
    layout: { kind: 'table', group_by: null },
    ...patch,
  };
}

type Success = Extract<SemanticSchemaManageResult, { ok: true }>;

function manage(request: SemanticSchemaManageRequest): SemanticSchemaManageResult {
  // 每个结果都按合同校验。
  return SemanticSchemaManageResultSchema.parse(manageSemanticSchema(database.getDb(), request));
}

function ok<A extends Success['action']>(action: A, request: SemanticSchemaManageRequest & { action: A }): Extract<Success, { action: A }> {
  const result = manage(request);
  if (!result.ok || result.action !== action) throw new Error(JSON.stringify(result));
  return result as Extract<Success, { action: A }>;
}

/** 两个项目：调研里两份带“研究论文”、一份带“论文”；资料里一份带“论文”。 */
function seed() {
  const db = database.getDb();
  const projects = createProjectLifecycle(db);
  const research = projects.create({ name: '调研' });
  const library = projects.create({ name: '资料' });
  const doc = (projectId: string, name: string) => workspace.createDocument(projectId, name);
  const [a, b, c, d] = [doc(research, 'a.md'), doc(research, 'b.md'), doc(research, 'c.md'), doc(library, 'd.md')];
  const layer = createSqliteSemanticLayer(db, { read: id => readWorkspaceDocumentIdentity(db, id) });
  const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['待读', '读完'] });
  const year = layer.defineProperty({ name: '年份', valueType: 'text' });
  const paper = layer.defineTag({ name: '论文', fields: [{ propertyId: year.id }] });
  const research2 = layer.defineTag({ name: '研究论文', fields: [{ propertyId: status.id }, { propertyId: year.id }], allowSimilar: true });
  const write = (projectId: string, id: string) => ({
    projectId, ref: { kind: 'document', id } as const,
    expectedRevision: layer.readObject(projectId, { kind: 'document', id }).revision,
  });
  layer.tagObject(write(research, a), ['研究论文']);
  layer.setValues(write(research, a), { 状态: '读完', 年份: '2021' });
  layer.tagObject(write(research, b), ['研究论文']);
  layer.setValues(write(research, b), { 年份: '约 2019' });
  layer.tagObject(write(research, c), ['论文']);
  layer.tagObject(write(library, d), ['论文']);
  const store = createSqliteSavedFilterStore(db);
  const board = store.create({
    projectId: research, name: '文稿进度', origin: 'user', pinned: true, conversationId: null,
    definition: definition({
      tags: [research2.id], where: [{ field: status.id, op: 'eq', value: status.options[1].id }],
      layout: { kind: 'board', group_by: status.id },
    }),
  });
  const plain = store.create({
    projectId: library, name: '全部论文', origin: 'user', pinned: true, conversationId: null, definition: definition({ tags: [paper.id] }),
  });
  return { db, research, library, a, b, c, d, status, year, paper, research2, board, plain, store };
}

describe('读出', () => {
  it('标签带文档数、相近名称、创建者；字段带填值数', () => {
    const { paper, research2, status, year } = seed();
    const overview = ok('read', { action: 'read' }).overview;
    const tags = new Map(overview.tags.map(tag => [tag.name, tag]));
    expect(tags.get('论文')).toMatchObject({ document_count: 2, similar: [{ id: research2.id, name: '研究论文' }] });
    expect(tags.get('研究论文')).toMatchObject({ document_count: 2, field_ids: [status.id, year.id] });
    expect(tags.get('论文')?.created_by)
      .toEqual({ kind: 'user', conversation_id: null, conversation_title: null, agent_id: null, root_agent: null });
    const properties = new Map(overview.properties.map(property => [property.name, property]));
    expect(properties.get('年份')?.document_count).toBe(2);
    expect([...(properties.get('年份')?.tag_ids ?? [])].sort()).toEqual([paper.id, research2.id].sort());
    expect(properties.get('状态')).toMatchObject({ value_type: 'select', document_count: 1 });
  });

  it('用在哪里：文档按项目分组，并列出引用它的保存的筛选', () => {
    const { paper } = seed();
    const usage = ok('usage', { action: 'usage', kind: 'tag', id: paper.id }).usage;
    expect(usage.projects.map(project => [project.name, project.document_count])).toEqual([['调研', 1], ['资料', 1]]);
    expect(usage.documents.map(document => document.title)).toEqual(['c.md', 'd.md']);
    expect(usage.saved_filters.map(filter => [filter.name, filter.project_name])).toEqual([['全部论文', '资料']]);
  });
});

describe('子任务做的改动', () => {
  it('标签创建者与改动记录带上发起子任务的 Agent，对话删除后仍在', () => {
    const { db } = seed();
    db.prepare('INSERT INTO conversations (conversation_id, title, project_id, created_at, last_event_at) VALUES (?, ?, NULL, 1, 1)')
      .run('conv', '整理论文');
    const insertRun = db.prepare(
      "INSERT INTO runs (id, conversation_id, kind, status, start_ts, agent_spec_id, parent_run_id) VALUES (?, 'conv', 'agent', 'running', 1, ?, ?)",
    );
    insertRun.run('run-root', 'research_v1', null);
    insertRun.run('run-child', 'subagent_general', 'run-root');
    const subrun: ActionRunActor = {
      kind: 'subrun', runId: 'run-child', rootRunId: 'run-root', parentRunId: 'run-root', conversationId: 'conv', toolCallId: 'call-1',
    };
    const layer = createSqliteSemanticLayer(db, { read: id => readWorkspaceDocumentIdentity(db, id) });
    withActionActor(subrun, () => {
      layer.defineTag({ name: '综述' });
      manage({ action: 'apply', operation: { op: 'rename_tag', tag: '论文', name: '期刊论文' } });
    });
    db.prepare('DELETE FROM conversations WHERE conversation_id = ?').run('conv');

    const overview = ok('read', { action: 'read' }).overview;
    const subtask = { kind: 'subrun', agent_id: 'subagent_general', root_agent: { agent_id: 'research_v1' } };
    expect(overview.tags.find(tag => tag.name === '综述')?.created_by).toMatchObject(subtask);
    expect(overview.changes[0]).toMatchObject({ summary: { kind: 'rename_tag', to: '期刊论文' }, actor: subtask });
  });
});

describe('合并', () => {
  it('预览给出文档数、已带目标的、补上的字段与要改写的筛选', () => {
    const { research2, paper } = seed();
    const preview = ok('preview', { action: 'preview', operation: { op: 'merge_tags', source: research2.id, target: paper.id } }).preview;
    expect(preview).toMatchObject({ kind: 'tag', documents: 2, already_target: 0, added_fields: ['状态'] });
    if (preview.kind !== 'tag') throw new Error('kind');
    expect(preview.saved_filters.map(filter => filter.name)).toEqual(['文稿进度']);
  });

  it('执行时保存的筛选一起改用目标标签；撤回整批恢复', () => {
    const { research2, paper, board, store, research } = seed();
    const applied = ok('apply', { action: 'apply', operation: { op: 'merge_tags', source: '研究论文', target: '论文' } });
    expect(applied.change).toMatchObject({ summary: { kind: 'merge_tags', objects: 2 }, saved_filter_count: 1, undone_at: null });
    expect(applied.overview.tags.map(tag => tag.name)).toEqual(['论文']);
    expect(store.read(research, board.id).definition.tags).toEqual([paper.id]);
    const undone = ok('undo', { action: 'undo', change_id: applied.change.id });
    expect(undone.saved_filters_skipped).toBe(0);
    expect(store.read(research, board.id).definition).toEqual(board.definition);
    expect(undone.overview.tags.map(tag => tag.name).sort()).toEqual(['论文', '研究论文'].sort());
    expect(undone.overview.changes[0]).toMatchObject({ id: applied.change.id, undone_at: expect.any(Number) });
    expect(research2.id).toBeTruthy();
  });

  it('筛选在改动之后又被用户改过时，撤回不覆盖它', () => {
    const { board, store, research } = seed();
    const applied = ok('apply', { action: 'apply', operation: { op: 'merge_tags', source: '研究论文', target: '论文' } });
    store.update(research, board.id, { definition: definition({ node_type: 'document' }) });
    const undone = ok('undo', { action: 'undo', change_id: applied.change.id });
    expect(undone.saved_filters_skipped).toBe(1);
    expect(store.read(research, board.id).definition.node_type).toBe('document');
  });
});

describe('删除与改类型', () => {
  it('删除字段：筛选去掉它的条件，看板按它分列的改回表格', () => {
    const { board, store, research, status } = seed();
    const applied = ok('apply', { action: 'apply', operation: { op: 'delete_property', property: status.id } });
    const after = store.read(research, board.id).definition;
    expect(after.where).toEqual([]);
    expect(after.layout).toEqual({ kind: 'table', group_by: null });
    ok('undo', { action: 'undo', change_id: applied.change.id });
    expect(store.read(research, board.id).definition).toEqual(board.definition);
  });

  it('改类型预览带上样例文档名', () => {
    const { year } = seed();
    const preview = ok('preview', { action: 'preview', operation: { op: 'change_property_type', property: year.id, value_type: 'number' } }).preview;
    if (preview.kind !== 'type') throw new Error('kind');
    expect([preview.total, preview.converted, preview.failed]).toEqual([2, 1, 1]);
    expect(preview.samples.failed).toEqual([{ document: expect.objectContaining({ title: 'b.md' }), from: '约 2019', to: null }]);
  });

  it('改型与保存的筛选在同一批次，撤回同时恢复筛选、字段类型和原值', () => {
    const { status, board, store, research, a, db } = seed();
    const before = store.read(research, board.id).definition;
    const operation = { op: 'change_property_type', property: status.id, value_type: 'text' } as const;
    const { change } = ok('apply', { action: 'apply', operation });
    expect(change.saved_filter_count).toBe(1);
    expect(store.read(research, board.id).definition).toMatchObject({ where: [], layout: {kind:'table'} });
    const layer = createSqliteSemanticLayer(db, {read: id => readWorkspaceDocumentIdentity(db,id)});
    const read = () => layer.readObject(research, { kind:'document', id:a });
    expect(read().values[status.id]).toBe('读完');
    const changed = read().revision;
    ok('undo', {action:'undo', change_id: change.id});
    expect(store.read(research, board.id).definition).toEqual(before);
    expect(read().values[status.id]).toBe(status.options[1].id);
    expect(read().revision).toBeGreaterThan(changed);
  });

  it('编辑选项：预览给出被删的选项与受影响的文档，筛选里用到被删选项的条件去掉', () => {
    const { status, board, store, research } = seed();
    const operation: SemanticSchemaOperation = { op: 'update_options', property: status.id, options: [{ id: status.options[0].id, name: '待读' }] };
    const preview = ok('preview', { action: 'preview', operation }).preview;
    expect(preview).toMatchObject({ kind: 'options', removed: ['读完'], documents: 1 });
    // 预览不写库。
    expect(ok('read', { action: 'read' }).overview.properties.find(item => item.id === status.id)?.options).toHaveLength(2);
    ok('apply', { action: 'apply', operation });
    expect(store.read(research, board.id).definition.where).toEqual([]);
    expect(store.read(research, board.id).definition.layout).toEqual({ kind: 'board', group_by: status.id });
  });

  it('改标签带的字段：按给出的顺序替换，值不动', () => {
    const { paper, status, year, research, c } = seed();
    const overview = ok('set_tag_fields', { action: 'set_tag_fields', tag: paper.id, field_ids: [status.id, year.id] }).overview;
    expect(overview.tags.find(tag => tag.id === paper.id)?.field_ids).toEqual([status.id, year.id]);
    expect(research && c).toBeTruthy();
  });

  it('语义层的错误原样返回，名称相近时带候选', () => {
    seed();
    const result = manage({ action: 'apply', operation: { op: 'rename_tag', tag: '论文', name: '研究论文集' } });
    expect(result).toMatchObject({ ok: false, code: 'similar_name' });
    expect(manage({ action: 'undo', change_id: 'missing' })).toMatchObject({ ok: false, code: 'change_not_found' });
  });
});

it('共用字段的记录与文档同 ID 时，标签管理预览只把真正的文档当作文档', () => {
  const { db, research, a, c, status, year, research2 } = seed();
  db.prepare('INSERT INTO semantic_record_containers(id) VALUES (?)').run(c);
  db.prepare('INSERT INTO semantic_records(id,container_id,position_key) VALUES (?,?,?)').run(a, c, 'a0');
  const layer = createSqliteSemanticLayer(db, { read: id => readWorkspaceDocumentIdentity(db, id) });
  const write = { projectId: research, ref: { kind: 'record', id: a }, expectedRevision: 0 } as const;
  const tagged = layer.tagObject(write, [research2.id]);
  layer.setValues({ ...write, expectedRevision: tagged.revision }, { [year.id]: '2099', [status.id]: status.options[1].id });
  expect(ok('preview', { action: 'preview', operation: { op: 'delete_tag', tag: research2.id } }).preview)
    .toMatchObject({ kind: 'tag', documents: 2 });
  expect(ok('preview', { action: 'preview', operation: {
    op: 'update_options', property: status.id, options: [status.options[0]],
  } }).preview).toMatchObject({ kind: 'options', documents: 1 });
  const preview = ok('preview', { action: 'preview', operation: { op: 'change_property_type', property: year.id, value_type: 'number' } }).preview;
  expect(preview).toMatchObject({ kind: 'type', total: 3, samples: { converted: [{ from: '2021' }] } });
});

it('已准备的改型保留并发编辑，目标列冲突、放弃和外层回滚均保留完整旧版本', async () => {
  const { db, research, a, b, c, year, research2, status } = seed();
  const dir = mkdtempSync(join(tmpdir(), 'semantic-retype-concurrent-'));
  const file = join(dir, 'workspace.sqlite');
  try {
    await db.backup(file);
    const first = new Database(file),
      writer = new Database(file);
    try {
      configureSqliteConnection(first);
      configureSqliteConnection(writer);
      const fields = createSemanticFieldPort(first, research, research2.id);
      const layer = createHostSemanticLayer(writer);
      const ref = (id: string) => ({ kind: 'document' as const, id });
      const read = (id: string) => layer.readObject(research, ref(id));
      const write = (id: string) => ({
        ref: ref(id),
        projectId: research,
        expectedRevision: read(id).revision,
      });
      const prepare = <T>(run: (commit: () => ReturnType<typeof fields.confirmType>) => T) =>
        fields.withTypeConfirmation(year.id, 'number', fields.previewType(year.id, 'number'), run);
      prepare(() => undefined);
      expect(read(a).values[year.id]).toBe('2021');
      expect(() =>
        prepare(commit => {
          layer.setValues(write(c), { 年份: '2025' });
          commit();
        })
      ).toThrow(/重新预览/);
      expect(read(c).values[year.id]).toBe('2025');
      expect(() =>
        prepare(commit =>
          first
            .transaction(() => {
              commit();
              throw new Error('取消布局提交');
            })
            .immediate()
        )
      ).toThrow('取消布局提交');
      expect(read(b).values[year.id]).toBe('约 2019');
      const change = prepare(commit => {
        // 准备的“下一版”不能被 restoreObject 提前读取。
        const input = write(a);
        expect(() => layer.restoreObject(input, input.expectedRevision + 1)).toThrow(
          /不在保留范围/
        );
        layer.setValues(input, { 状态: '待读' });
        return commit();
      });
      assert(change.kind === 'changed');
      expect(read(a).values).toMatchObject({ [year.id]: 2021, [status.id]: status.options[0].id });
      const applied = read(a).revision;
      const times = writer.prepare<[string], { recorded_at: number }>(
        "SELECT recorded_at FROM semantic_published_versions WHERE object_kind='document' AND object_id=? ORDER BY revision DESC LIMIT 2"
      ).all(a);
      expect(times[0].recorded_at).toBeGreaterThanOrEqual(times[1].recorded_at);
      const snapshot = writer
        .prepare<
          [string, number],
          { json: string }
        >("SELECT json(property_values) json FROM semantic_object_versions WHERE object_kind='document' AND object_id=? AND revision=?")
        .get(a, applied);
      assert(snapshot);
      expect(JSON.parse(snapshot.json)).toMatchObject({
        [year.id]: 2021,
        [status.id]: status.options[0].id,
      });
      fields.withUndo(change.changeId, commit => {
        layer.setValues(write(a), { 状态: '读完' });
        commit();
      });
      expect(read(a).values).toMatchObject({
        [year.id]: '2021',
        [status.id]: status.options[1].id,
      });
      expect(read(b).values[year.id]).toBe('约 2019');
      expect(read(c).values[year.id]).toBe('2025');
      expect(
        first.prepare("SELECT 1 FROM semantic_retype_publications WHERE state<>'published'").get()
      ).toBeUndefined();
    } finally {
      writer.close();
      first.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('v87 工作区升级后仍能读取原快照，并能提交和撤回新的改型', async () => {
  const { db, research, research2, year, a } = seed();
  const dir = mkdtempSync(join(tmpdir(), 'semantic-retype-v87-'));
  const file = join(dir, 'workspace.sqlite');
  const migrated = new DatabaseService(file);
  try {
    await db.backup(file);
    const legacy = new Database(file);
    const historyQuery = "SELECT revision, json(property_values) AS vals FROM semantic_object_versions WHERE object_kind='document' AND object_id=? ORDER BY revision";
    let original: unknown[];
    try {
      // 还原 v87 快照与触发器依赖的边界，保留真实文档、标签、字段和每一版快照。
      legacy.exec(`DROP VIEW semantic_published_versions;
        DROP TRIGGER semantic_displace_draft_version;
        DROP INDEX idx_semantic_versions_retype;
        ALTER TABLE semantic_object_versions DROP COLUMN retype_token;
        DROP TABLE semantic_retype_cells;
        DROP TABLE semantic_retype_publications;
        PRAGMA user_version=87`);
      original = legacy.prepare(historyQuery).all(a);
    } finally {
      legacy.close();
    }
    migrated.initialize();
    const current = migrated.getDb();
    expect(current.prepare(historyQuery.replace('semantic_object_versions', 'semantic_published_versions')).all(a)).toEqual(original);
    const fields = createSemanticFieldPort(current, research, research2.id);
    const values = () => createHostSemanticLayer(current).readObject(research, { kind: 'document', id: a }).values;
    const changed = fields.confirmType(year.id, 'number', fields.previewType(year.id, 'number'));
    assert(changed.kind === 'changed');
    expect(values()[year.id]).toBe(2021);
    fields.undo(changed.changeId);
    expect(values()[year.id]).toBe('2021');
    expect(current.pragma('foreign_key_check')).toEqual([]);
  } finally {
    migrated.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
