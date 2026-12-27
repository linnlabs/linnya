import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { formatHostFileLocator } from '@app/schemas/file-locator';
import express from 'express';
import { DecisionAnswerResponseSchema, DecisionCardListSchema, DecisionCardSchema, type DecisionAnswerRequest } from '@app/schemas/conversation-decisions';
import { createProjectLifecycle } from 'src/domains/projects';
import { runMigrationStep } from 'src/electron-main/services/database/migrations';
import { registerDocumentTypeBackendHook, unregisterDocumentTypeBackendHook } from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { createConversationDecisionRouter } from 'src/features/conversation/decisions/conversationDecisionRouter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { controlDecisions } from '../../conversation-control/orchestration/controlDecisions';
import { createDecisionFixture } from './decisionFixture';

type Fixture = Awaited<ReturnType<typeof createDecisionFixture>>;
type App = ReturnType<Fixture['open']>;

const CARD_OPTIONS = ['create', '--title', '首页改版方向',
  '--option', 'compact=紧凑版', '--option', 'story=叙事版', '--option-detail', 'story=首屏更高，先讲故事', '--recommend', 'compact'];

const withBody = (body: string) => [...CARD_OPTIONS, '--body', body];
const TEXT_CARD = withBody('现有首屏没有说明产品用途，建议调整首页首屏。');

let fixture: Fixture;
let app: App;
const opened: App[] = [];

function open(): App {
  const instance = fixture.open();
  opened.push(instance);
  return instance;
}

beforeEach(async () => {
  fixture = await createDecisionFixture();
  app = open();
});
afterEach(async () => {
  for (const instance of opened.splice(0)) instance.close();
  await fixture.cleanup();
});

async function createCard(conversationId: string, runId: string, argv = TEXT_CARD, target = app): Promise<string> {
  const created = await target.cli(conversationId, runId, argv);
  expect(created.stderr).toBe('');
  const id = /dec_[0-9a-f]{12}/u.exec(created.stdout)?.[0];
  if (!id) throw new Error(`No card id in ${created.stdout}`);
  return id;
}
const choose = (option_id: string, materials_revision: string | null = null) => ({ option_id, note: null, materials_revision });

async function userAnswer(id: string, request: DecisionAnswerRequest = choose('compact'), target = app) {
  const result = await target.decisions.answerAsUser(id, request);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

describe('决策卡：提出、答复与送回', () => {
  it('提出后重启仍在；答复与送达登记一起提交，并写明谁选的、这不是命令批准也不是验收', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const id = await createCard('chat', runId);
    app.close();

    const restarted = open();
    expect(await restarted.decisions.listForConversation('chat')).toMatchObject([
      { id, status: 'open', responsible: 'user', run_id: 'run-1', project_id: fixture.projectId, answer: null },
    ]);
    const answered = await restarted.decisions.answerAsUser(id, { option_id: 'story', note: '保留旧标题', materials_revision: null });
    expect(answered).toMatchObject({ ok: true, value: { outcome: 'accepted',
      card: { status: 'answered', answer: { option_id: 'story', answered_by: 'user', delivery: 'pending' } } } });
    const [delivery] = restarted.deliveries.list();
    expect(delivery).toMatchObject({ conversation_id: 'chat', timing: 'next_step' });
    for (const fact of [id, '叙事版', '保留旧标题', '用户本人', '不代表批准任何命令', '不代表任务通过验收']) expect(delivery.content).toContain(fact);
    expect(restarted.deliveries.poked).toEqual(['chat']);

    restarted.deliveries.deliver('run-2');
    expect((await restarted.decisions.listForConversation('chat'))[0].answer?.delivery).toBe('delivered');
  });

  it('登记送达失败时答复也不算数，卡片仍可重新回答', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const id = await createCard('chat', runId);
    app.deliveries.control.failNext = true;
    await expect(app.decisions.answerAsUser(id, choose('compact'))).rejects.toThrow('delivery registration failed');
    expect((await app.decisions.listForConversation('chat'))[0]).toMatchObject({ status: 'open', answer: null });
    expect(app.deliveries.list()).toEqual([]);

    app.deliveries.control.failNext = false;
    expect((await userAnswer(id)).outcome).toBe('accepted');
  });

  it('两个窗口同时回答只算第一份，另一个窗口看到已选定的结果', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const id = await createCard('chat', runId);
    const outcomes = await Promise.all([userAnswer(id, choose('compact')), userAnswer(id, choose('story'))]);
    expect(outcomes.map(item => item.outcome).sort()).toEqual(['accepted', 'already_answered']);
    expect(new Set(outcomes.map(item => item.card.answer?.option_id)).size).toBe(1);
    expect(app.deliveries.list()).toHaveLength(1);
  });

  it('选项不存在时不落库；别的卡编号一律按不存在处理', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const id = await createCard('chat', runId);
    expect(await app.decisions.answerAsUser(id, choose('other'))).toMatchObject({ ok: false, code: 'invalid_option' });
    expect(await app.decisions.answerAsUser('dec_missing', choose('compact'))).toMatchObject({ ok: false, code: 'not_found' });
    expect(app.deliveries.list()).toEqual([]);
  });
});

it('旧卡在启动时一次升级，保留前后图的原始摘要、转交和历史答复，待答卡仍能核对并作答', async () => {
  const { runId } = await app.startRun('chat', 'old');
  const bytes = await fixture.image('red');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  for (const name of ['甲.png', '乙.png']) await app.writeFile('chat', name, bytes);
  const proposal = {
    title: '版式', change: '调整首屏', approach: '精简标题', reason: '减少换行',
    options: [{ id: 'compact', label: '紧凑', detail: null }, { id: 'story', label: '叙事', detail: null }],
    recommended_option_id: 'compact', meanwhile: null,
    materials: [{ kind: 'comparison', title: '首屏', before: { path: 'conversation:/甲.png', sha256 }, after: { path: 'conversation:/乙.png', sha256 } }],
  };
  const insert = app.db.prepare(`INSERT INTO conversation_decisions (id, conversation_id, run_id, created_at, proposal_json)
    VALUES (?, 'chat', ?, 1, ?)`);
  insert.run('pending', runId, JSON.stringify(proposal));
  insert.run('answered', runId, JSON.stringify({ ...proposal, materials: [
    { kind: 'document', title: '已删除的文档', node_id: 'gone', path: 'workspace:/说明.md', version: 'old-version' },
  ] }));
  app.db.prepare(`UPDATE conversation_decisions SET status='answered', answer_json=? WHERE id='answered'`)
    .run(JSON.stringify({ option_id: 'story', note: '已看过', answered_by: 'user', answered_at: 2 }));
  app.db.exec(`UPDATE conversation_decisions SET forward_conversation_id='lead', forward_run_id='lead-run',
    forward_recommendation='建议紧凑', forwarded_at=2 WHERE id='pending'; PRAGMA user_version = 90`);
  // 第二笔落库被拒时，第一笔和版本号也不能提前生效。
  app.db.exec(`CREATE TEMP TRIGGER reject_upgrade BEFORE UPDATE ON conversation_decisions WHEN OLD.id='answered'
    BEGIN SELECT RAISE(ABORT, 'stop'); END`);
  expect(() => runMigrationStep(app.db, 90)).toThrow();
  expect(app.db.pragma('user_version', { simple: true })).toBe(90);
  expect(app.db.prepare(`SELECT COUNT(*) AS n FROM conversation_decisions WHERE json_type(proposal_json, '$.change') IS NOT NULL`).get()).toEqual({ n: 2 });
  app.close();
  const upgraded = open();
  const [pending, answered] = await upgraded.decisions.listForConversation('chat');
  expect(pending).toMatchObject({ forward: { recommendation: '建议紧凑' }, material_states: ['current', 'current'],
    proposal: { materials: [{ kind: 'image', href: 'conversation:/甲.png' }, { kind: 'image', href: 'conversation:/乙.png' }] } });
  for (const text of ['调整首屏', '精简标题', '减少换行', '甲.png', '乙.png']) expect(pending.proposal.body).toContain(text);
  expect(answered).toMatchObject({ answer: { option_id: 'story', note: '已看过' }, material_states: ['missing'],
    proposal: { materials: [{ kind: 'document', href: 'workspace:/说明.md', version: 'old-version' }] } });
  expect(await upgraded.decisions.listAwaitingUser()).toMatchObject([{ id: 'pending' }]);
  expect((await userAnswer('pending', choose('compact'), upgraded)).outcome).toBe('accepted');
});

// 升级编号调整过：有的库已是现行卡片结构，版本号却停在前两步。补跑时不能动已有的卡，也不能漏建后加的表。
it.each([90, 91])('卡片已是现行结构、版本号停在 %i 的库，启动后补齐其余升级，卡片和答复不变', async version => {
  const { runId } = await app.startRun('chat', 'run-1');
  const waiting = await createCard('chat', runId);
  const done = await createCard('chat', runId);
  await userAnswer(done, choose('compact'));
  app.db.prepare("UPDATE conversation_decisions SET external_sender = ?, answer_read_at = 5 WHERE id = ?")
    .run(JSON.stringify({ entry: 'linnya_cli', name: 'Claude Code' }), done);
  const rows = () => app.db.prepare('SELECT * FROM conversation_decisions ORDER BY id').all();
  const before = rows();
  app.db.exec(`DROP TABLE semantic_record_system_fields; PRAGMA user_version = ${version}`);
  app.close();
  const upgraded = open();
  expect(upgraded.db.prepare('SELECT * FROM conversation_decisions ORDER BY id').all()).toEqual(before);
  expect(upgraded.db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'semantic_record_system_fields'").get()).toEqual({ n: 1 });
  expect((await userAnswer(waiting, choose('story'), upgraded)).outcome).toBe('accepted');
});

describe('决策卡：材料', () => {
  it('引用式链接、表格和图片从 Markdown 提取，重复地址只固定一次，示例代码和远端地址不打开', async () => {
    const { runId } = await app.startRun('chat', 'markdown');
    await app.writeFile('chat', '资料 甲.md', '正文');
    await app.writeFile('chat', '画面.png', await fixture.image('red'));
    const body = [
      '| 资料 | 页面 |', '| --- | --- |', `| [${'长'.repeat(201)}][ref] | ![画面](conversation:/画面.png) |`,
      '', '[ref]: ./资料%20甲.md', '', '[同一份](<资料 甲.md>)',
      '`[示例](missing.md)` ![远端](https://example.org/p.png) [网页](http://example.org) [标题](#heading) [信箱](mailto:test@example.org)',
      '', '```html', '![图片](missing.png)', '```', '```svg', '[文档](workspace:/不存在.md)', '```',
    ].join('\n');
    const id = await createCard('chat', runId, withBody(body));
    const card = await app.decisions.readCard(id);
    expect(card?.proposal).toMatchObject({ body, materials: [
      { kind: 'file', title: '长'.repeat(200), href: '资料 甲.md', locator: 'conversation:/资料 甲.md' },
      { kind: 'image', title: '画面', href: 'conversation:/画面.png' },
    ] });
  });

  it('一次指出失效的文件、图片和文档，不提交部分卡片', async () => {
    const { runId } = await app.startRun('chat', 'invalid');
    await app.writeFile('chat', 'preview/not-image.png', '不是图片');
    const files = ['preview', '../workspace.sqlite', 'conversation:/missing', 'conversation:/../outside', 'workspace:/消失.md'];
    const images = ['preview/not-image.png', 'file:///tmp/outside.png'];
    const body = [...files.map(address => `[资料](${address})`), ...images.map(address => `![图](${address})`)].join('\n');
    const failed = await app.cli('chat', runId, withBody(body));
    expect(failed.exitCode).toBe(2);
    for (const address of [...files, ...images]) expect(failed.stderr).toContain(address);
    expect(await app.decisions.listForConversation('chat')).toEqual([]);
  });

  it('固定 HTML 预览与本机文件，网页不抓取。文件变化后须重看，随后缺失不能沿用刚看的版本', async () => {
    const { runId } = await app.startRun('chat', 'run-link');
    const file = join(fixture.root, 'external.dat');
    await writeFile(file, Buffer.alloc(21 * 1024 * 1024));
    await app.writeFile('chat', 'preview/index.html', '<p>初稿</p>');
    const local = await app.workDirectoryAdmission.withAdmission({ conversationId: 'chat' }, directory =>
      formatHostFileLocator(join(directory.absolutePath, 'preview/index.html')));
    const localId = await createCard('chat', runId, withBody(`[预览](${local})`));
    expect((await app.decisions.readCard(localId))?.proposal.materials).toMatchObject([
      { kind: 'file', locator: 'conversation:/preview/index.html' },
    ]);
    const external = formatHostFileLocator(file);
    const id = await createCard('chat', runId, withBody(`[预览](preview/index.html) [附录](${external}) [来源](https://example.org/page?a=b)`));
    const original = await app.decisions.readCard(id);
    expect(original).toMatchObject({ material_states: ['current', 'current'], proposal: { materials: [
      { kind: 'file', locator: 'conversation:/preview/index.html' }, { kind: 'file', locator: external },
    ] } });
    await app.writeFile('chat', 'preview/index.html', '<p>新稿</p>');
    const changed = await userAnswer(id);
    expect(changed).toMatchObject({ outcome: 'materials_changed', card: { material_states: ['changed', 'current'] } });
    expect(changed.card.materials_revision).not.toBe(original?.materials_revision);
    await rm(file);
    const missing = await userAnswer(id, choose('compact', changed.card.materials_revision));
    expect(missing).toMatchObject({ outcome: 'materials_changed', card: { material_states: ['changed', 'missing'] } });
    expect((await userAnswer(id, choose('compact', missing.card.materials_revision))).outcome).toBe('accepted');
    const output = (await app.cli('chat', runId, ['show', id])).stdout;
    // 原文各引用一次，重看清单只列变化和缺失的两项。
    expect(output.split('preview/index.html')).toHaveLength(3);
    expect(output.split(external)).toHaveLength(3);
    expect(output.split('https://example.org/page?a=b')).toHaveLength(2);
  });

  it('主控可以不选，但不能省略要求或又选一个方案', async () => {
    fixture.delegate('lead', 'worker', '对比布局');
    const lead = await app.startRun('lead', 'lead-run');
    const worker = await app.startRun('worker', 'worker-run');
    const id = await createCard('worker', worker.runId);
    const answer = ['answer', id, '--none'];
    for (const args of [answer, [...answer, '--note', '  '], [...answer, '--note', '调整', '--option', 'compact']]) {
      expect((await app.cli('lead', lead.runId, args)).exitCode).toBe(2);
    }
    const note = '保留原来的导航，重新设计首屏。';
    expect((await app.cli('lead', lead.runId, [...answer, '--note', note])).exitCode).toBe(0);
    expect((await app.decisions.readCard(id))?.answer).toMatchObject({ option_id: null, note, answered_by: 'lead' });
    expect(app.deliveries.list()[0].content).toContain(note);
    for (const args of [['list', '--all'], ['show', id]]) expect((await app.cli('worker', worker.runId, args)).stdout).toContain('都没选');
  });

  it('图片被改写后先退回重看，确认后才收下；看到的图与提卡时不同就不再给出', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    await app.writeFile('chat', 'before.png', await fixture.image('red'));
    await app.writeFile('chat', 'shots/after.png', await fixture.image('green'));
    const id = await createCard('chat', runId, withBody('![改前](before.png) ![改后](shots/after.png)'));
    const [card] = await app.decisions.listForConversation('chat');
    expect(card.material_states).toEqual(['current', 'current']);
    const material = card.proposal.materials[1];
    if (material.kind !== 'image') throw new Error('expected second image');
    expect(material.image.path).toBe('conversation:/shots/after.png');
    expect((await app.decisions.readImage(id, material.image.sha256))?.mediaType).toBe('image/png');
    expect(await app.decisions.readImage(id, 'f'.repeat(64))).toBeNull();

    await app.writeFile('chat', 'shots/after.png', await fixture.image('blue'));
    expect(await app.decisions.readImage(id, material.image.sha256)).toBeNull();
    const bounced = await userAnswer(id);
    expect(bounced).toMatchObject({ outcome: 'materials_changed', card: { status: 'open', material_states: ['current', 'changed'] } });
    await app.writeFile('chat', 'before.png', await fixture.image('yellow'));
    const retry = await userAnswer(id, choose('compact', bounced.card.materials_revision));
    expect(retry).toMatchObject({ outcome: 'materials_changed', card: { material_states: ['changed', 'changed'], answer: null } });
    expect(retry.card.materials_revision).not.toBe(bounced.card.materials_revision);
    expect(app.deliveries.list()).toEqual([]);
    expect((await userAnswer(id, choose('compact', retry.card.materials_revision))).outcome).toBe('accepted');
    expect(app.deliveries.list()[0].content).toContain('材料发生变化');
  });

  it('同摘要的第一份图片被改写后，仍能读到同卡的另一份原图', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const original = await fixture.image('red');
    await app.writeFile('chat', 'a.png', original);
    await app.writeFile('chat', 'b.png', original);
    const id = await createCard('chat', runId, withBody('![改前](a.png) ![改后](b.png)'));
    const [card] = await app.decisions.listForConversation('chat');
    const material = card.proposal.materials[1];
    if (material.kind !== 'image') throw new Error('expected second image');
    await app.writeFile('chat', 'a.png', await fixture.image('green'));
    expect((await app.decisions.readImage(id, material.image.sha256))?.mediaType).toBe('image/png');
    await app.writeFile('chat', 'b.png', await fixture.image('blue'));
    expect(await app.decisions.readImage(id, material.image.sha256)).toBeNull();
  });

  it('文档按节点身份跟踪：改名不算变，正文变了要重看，删除后按缺失处理', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const doc = (text: string) => JSON.stringify({ type: 'doc', content: [{ type: 'rootBlock', attrs: { id: 'rb' },
      content: [{ type: 'baseBlock', attrs: { id: 'bb', blockType: 'base' }, content: [{ type: 'text', text }] }] }] });
    const addVersion = (id: string, order: number, text: string) => app.db
      .prepare('INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id) VALUES (?, ?, ?, ?, 1, ?, NULL)')
      .run(id, 'doc', order, doc(text), order);
    app.db.prepare("INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES ('doc', ?, 'document', '方案.md', 1, 1)").run(fixture.projectId);
    addVersion('v1', 1, '第一稿');
    const id = await createCard('chat', runId, withBody('[设计稿](workspace:/方案.md)'));
    const state = async () => (await app.decisions.listForConversation('chat'))[0].material_states[0];

    app.db.prepare("UPDATE workspace_nodes SET name = '改名.md' WHERE id = 'doc'").run();
    expect(await state()).toBe('current');
    addVersion('v2', 2, '第二稿');
    expect(await state()).toBe('changed');
    const [seen] = await app.decisions.listForConversation('chat');
    addVersion('v3', 3, '第三稿');
    const retry = await userAnswer(id, choose('story', seen.materials_revision));
    expect(retry.outcome).toBe('materials_changed');
    expect(retry.card.materials_revision).not.toBe(seen.materials_revision);
    app.db.prepare("UPDATE workspace_nodes SET deleted_at = 9 WHERE id = 'doc'").run();
    expect(await state()).toBe('missing');
    expect((await userAnswer(id, choose('story', retry.card.materials_revision))).outcome).toBe('materials_changed');
    expect(app.deliveries.list()).toEqual([]);
  });

  it('引用任务表一类容纳记录的文档时，表里照常更新不要求重看，删掉仍按缺失处理', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    let edits = 0;
    registerDocumentTypeBackendHook({
      docType: 'record-sheet', displayName: '记录表', readRecordTagIds: () => [],
      readVfsContent: () => ({ contentType: 'text/plain', text: '', metadata: { sourceKey: String(edits += 1) } }),
    });
    try {
      app.db.prepare("INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES ('sheet', ?, 'record-sheet', '任务', 1, 1)").run(fixture.projectId);
      const id = await createCard('chat', runId, withBody('进度见[任务表](workspace:/任务)'));
      expect(await app.decisions.readCard(id)).toMatchObject({ material_states: ['current'] });
      app.db.prepare("UPDATE workspace_nodes SET deleted_at = 9 WHERE id = 'sheet'").run();
      expect(await app.decisions.readCard(id)).toMatchObject({ material_states: ['missing'] });
    } finally {
      unregisterDocumentTypeBackendHook('record-sheet');
    }
  });
});

describe('决策卡：替换、撤回与历史截断', () => {
  it('新卡替换旧卡后旧卡不能再回答，撤回的卡也不能', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const first = await createCard('chat', runId);
    const second = await createCard('chat', runId, [...TEXT_CARD, '--replaces', first]);
    expect(await userAnswer(first)).toMatchObject({ outcome: 'not_open', card: { status: 'replaced', replaced_by: second } });
    expect((await app.cli('chat', runId, ['withdraw', second])).exitCode).toBe(0);
    expect((await userAnswer(second)).outcome).toBe('not_open');
    expect((await app.cli('chat', runId, [...TEXT_CARD, '--replaces', first])).stderr).toContain('已被新卡替换');
    expect(app.deliveries.list()).toEqual([]);
  });

  it('从某条消息重新开始时，之后提出的卡一起清掉，被它替换的旧卡重新可答', async () => {
    const first = await app.startRun('chat', 'run-1');
    const kept = await createCard('chat', first.runId);
    const second = await app.startRun('chat', 'run-2');
    await createCard('chat', second.runId, [...TEXT_CARD, '--replaces', kept]);

    await app.eventStore.truncateFromEvent('chat', second.messageId);
    expect(await app.decisions.listForConversation('chat')).toMatchObject([{ id: kept, status: 'open', replaced_by: null }]);
    await app.eventStore.truncateFromEvent('chat', first.messageId);
    expect(await app.decisions.listForConversation('chat')).toEqual([]);
  });
});

describe('决策卡：派活中的责任', () => {
  beforeEach(() => fixture.delegate('lead', 'worker', '对比布局'));

  async function expectHidden(run: string, id: string) {
    expect((await app.cli('lead', run, ['list', '--all'])).stdout).not.toContain(id);
    for (const [operation, ...args] of [['show'], ['answer', '--option', 'compact'], ['forward', '--recommendation', '建议']]) {
      const missing = await app.cli('lead', run, [operation, 'dec_000000000000', ...args]);
      expect(missing.exitCode).toBe(1);
      expect(await app.cli('lead', run, [operation, id, ...args])).toEqual(missing);
    }
  }

  it('主控权限只属于直接派活且仍能处理这张卡的根前台运行，子运行仍能读本对话的卡', async () => {
    await app.startRun('lead', 'main');
    const own = await createCard('lead', 'main');
    await app.startRun('worker', 'worker-run');
    const id = await createCard('worker', 'worker-run');
    app.db.exec(`INSERT INTO runs(id, conversation_id, kind, status, parent_run_id, agent_spec_id, start_ts)
      VALUES ('child', 'lead', 'agent', 'running', 'main', 'subagent_general', 42)`);
    expect((await app.cli('lead', 'child', ['show', own])).stdout).toContain(own);
    await expectHidden('child', id);
    await app.startRun('lead', 'special', 'specialist');
    await expectHidden('special', id);
    app.db.prepare('UPDATE runs SET metadata_json = ? WHERE id = ?').run(JSON.stringify({ lane: 'background' }), 'main');
    await expectHidden('main', id);
    app.db.prepare('UPDATE runs SET metadata_json = ? WHERE id = ?').run(JSON.stringify({ lane: 'foreground' }), 'main');
    fixture.reachable.lead = false;
    await expectHidden('main', id);
    fixture.reachable.lead = true;
    expect((await app.cli('lead', 'main', ['show', id])).stdout).toContain(id);
    const inspect = app.materials.inspect;
    vi.spyOn(app.materials, 'inspect').mockImplementationOnce(async (...args) => {
      const result = await inspect(...args);
      fixture.reachable.lead = false;
      return result;
    });
    expect((await app.cli('lead', 'main', ['answer', id, '--option', 'compact'])).exitCode).toBe(1);
    expect(app.deliveries.list()).toEqual([]);
  });

  it('主控用查看时的版本确认材料，旧版本和未带版本的确认都不能投递', async () => {
    await app.startRun('lead', 'main');
    await app.startRun('worker', 'worker-run');
    await app.writeFile('worker', 'a.png', await fixture.image('red'));
    const id = await createCard('worker', 'worker-run', withBody('![示例](a.png)'));
    const show = async () => {
      const [card] = await app.decisions.listForConversation('worker');
      expect((await app.cli('lead', 'main', ['show', id])).stdout).toContain(card.materials_revision);
      return card.materials_revision;
    };
    await app.writeFile('worker', 'a.png', await fixture.image('green'));
    const seen = await show();
    await app.writeFile('worker', 'a.png', await fixture.image('blue'));
    const args = ['answer', id, '--option', 'story', '--accept-changed'];
    expect((await app.cli('lead', 'main', args)).exitCode).toBe(2);
    const refused = await app.cli('lead', 'main', [...args, seen]);
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain(await show());
    expect(app.deliveries.list()).toEqual([]);
    expect((await app.cli('lead', 'main', [...args, await show()])).exitCode).toBe(0);
    expect(app.deliveries.list()).toHaveLength(1);
    await expectHidden('main', id);
  });

  it.each(['用户', '主控'])('图片改动后又还原，%s不能用中间版本确认，重看后只能送一次', async who => {
    await app.startRun('lead', 'main');
    await app.startRun('worker', 'worker-run');
    const original = await fixture.image('red');
    await app.writeFile('worker', 'a.png', original);
    const id = await createCard('worker', 'worker-run', withBody('![示例](a.png)'));
    await app.writeFile('worker', 'a.png', await fixture.image('blue'));
    const changed = await userAnswer(id);
    expect(changed.outcome).toBe('materials_changed');
    await app.writeFile('worker', 'a.png', original);
    const confirm = (revision: string) => app.cli('lead', 'main', ['answer', id, '--option', 'compact', '--accept-changed', revision]);
    const revision = changed.card.materials_revision;
    if (who === '主控') expect((await confirm(revision)).exitCode).not.toBe(0);
    else expect((await userAnswer(id, choose('compact', revision))).outcome).toBe('materials_changed');
    const [latest] = await app.decisions.listForConversation('worker');
    expect(latest).toMatchObject({ status: 'open', answer: null, material_states: ['current'] });
    expect(app.deliveries.list()).toEqual([]);
    if (who === '主控') expect((await confirm(latest.materials_revision)).exitCode).toBe(0);
    else expect((await userAnswer(id)).outcome).toBe('accepted');
    expect(app.deliveries.list()).toHaveLength(1);
  });

  it('先归主控，主控转交后归用户；只有一张能回答的卡，答复回到原对话', async () => {
    const lead = await app.startRun('lead', 'run-lead');
    const worker = await app.startRun('worker', 'run-worker');
    const id = await createCard('worker', worker.runId);
    expect(await app.decisions.listAwaitingUser()).toEqual([]);
    expect((await app.cli('lead', lead.runId, ['list'])).stdout).toContain(id);
    expect((await app.cli('worker', worker.runId, ['answer', id, '--option', 'compact'])).exitCode).toBe(1);

    const forwarded = await app.cli('lead', lead.runId, ['forward', id, '--recommendation', '建议紧凑版，改动更小']);
    expect(forwarded.exitCode).toBe(0);
    expect(await app.decisions.listAwaitingUser()).toMatchObject([{ id, responsible: 'user' }]);
    expect(await app.decisions.listForConversation('lead')).toMatchObject([
      { id, conversation_id: 'worker', forward: { run_id: 'run-lead', recommendation: '建议紧凑版，改动更小' } },
    ]);
    await expectHidden(lead.runId, id);
    await userAnswer(id);
    expect(app.deliveries.list()).toMatchObject([{ conversation_id: 'worker' }]);
  });

  it('转交意见过长当场退回，卡片仍能读、仍归主控', async () => {
    const lead = await app.startRun('lead', 'run-lead');
    const worker = await app.startRun('worker', 'run-worker');
    const id = await createCard('worker', worker.runId);
    const rejected = await app.cli('lead', lead.runId, ['forward', id, '--recommendation', '长'.repeat(4001)]);
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stderr).toContain('recommendation');
    expect(await app.decisions.listForConversation('worker')).toMatchObject([{ id, responsible: 'lead', forward: null }]);
  });

  it('主控答复写明不是用户本人；用户随时可以在原对话直接作答', async () => {
    const lead = await app.startRun('lead', 'run-lead');
    const worker = await app.startRun('worker', 'run-worker');
    const byLead = await createCard('worker', worker.runId);
    expect((await app.cli('lead', lead.runId, ['answer', byLead, '--option', 'story', '--note', '先讲故事'])).exitCode).toBe(0);
    expect(app.deliveries.list()[0].content).toContain('不是用户本人');
    expect((await app.decisions.listForConversation('worker'))[0].answer).toMatchObject({ answered_by: 'lead', note: '先讲故事' });

    const byUser = await createCard('worker', worker.runId);
    expect(await userAnswer(byUser)).toMatchObject({ outcome: 'accepted', card: { answer: { answered_by: 'user' } } });
    await expectHidden(lead.runId, byUser);
    expect(app.deliveries.list()).toHaveLength(2);
  });

  it('主控不能处理或被删除后归用户；转交所在的回合被截断则回到主控', async () => {
    const lead = await app.startRun('lead', 'run-lead');
    const worker = await app.startRun('worker', 'run-worker');
    const id = await createCard('worker', worker.runId);
    const responsible = async () => (await app.decisions.listForConversation('worker'))[0].responsible;
    expect(await responsible()).toBe('lead');
    fixture.reachable.lead = false;
    expect(await responsible()).toBe('user');
    fixture.reachable.lead = true;

    await app.cli('lead', lead.runId, ['forward', id, '--recommendation', '请用户定']);
    await app.eventStore.truncateFromEvent('lead', lead.messageId);
    expect(await responsible()).toBe('lead');

    // 删除时由真实的外键解除派活关系，卡本身没有写入。
    app.db.prepare(`INSERT INTO conversation_delegations(id, project_id, lead_conversation_id, conversation_id, title, agent_id, created_at)
      VALUES ('job', ?, 'lead', 'worker', '对比布局', 'default', 1)`).run(fixture.projectId);
    const before = app.changes.count;
    await app.eventStore.deleteConversation('lead');
    expect(app.changes.count).toBe(before + 1);
    expect(await responsible()).toBe('user');
    expect(await app.decisions.listAwaitingUser()).toMatchObject([{ id, forward: null }]);
    await app.eventStore.deleteConversation('worker');
    expect(await app.decisions.listAwaitingUser()).toEqual([]);
  });

  it('别的对话看不到、也回答不了不属于它的卡', async () => {
    const worker = await app.startRun('worker', 'run-worker');
    const stranger = await app.startRun('stranger', 'run-stranger');
    const id = await createCard('worker', worker.runId);
    for (const argv of [['show', id], ['withdraw', id], ['answer', id, '--option', 'compact'], ['forward', id, '--recommendation', 'x'],
      [...TEXT_CARD, '--replaces', id]]) {
      const denied = await app.cli('stranger', stranger.runId, argv);
      expect(denied.exitCode, argv[0]).toBe(1);
      expect(denied.stderr, argv[0]).not.toContain('首页改版方向');
    }
    expect((await app.cli('stranger', stranger.runId, ['list'])).stdout).not.toContain(id);
    // 冒用别人的运行编号同样被拒，卡片不会记到那次运行名下。
    expect((await app.cli('stranger', worker.runId, TEXT_CARD)).exitCode).toBe(77);
  });
});

describe('决策卡：权限档与输入方式', () => {
  it('只读档可以提文字卡、撤回和转交，不能替被派对话做决定，也不能借此写别的数据', async () => {
    fixture.delegate('lead', 'worker', '对比布局');
    const lead = await app.startRun('lead', 'run-lead');
    const worker = await app.startRun('worker', 'run-worker');
    const own = await app.cli('lead', lead.runId, TEXT_CARD, 'read_only', 'denied');
    expect(own).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('结束本轮') });
    const id = await createCard('worker', worker.runId);
    expect(await app.cli('lead', lead.runId, ['answer', id, '--option', 'compact'], 'read_only')).toMatchObject({ exitCode: 77 });
    for (const args of [['list'], ['show', id], ['forward', id, '--recommendation', '请用户定']]) {
      const denied = await app.cli('lead', lead.runId, args, 'read_only', 'denied');
      expect(denied.exitCode).toBe(77);
      expect(denied.stdout + denied.stderr).not.toContain(TEXT_CARD[2]);
    }
    expect((await app.cli('lead', lead.runId, ['forward', id, '--recommendation', '请用户定'], 'read_only')).exitCode).toBe(0);
  });

  it('说明文件按实际引用申报权限，读取前核对对话目录，声明后不再换正文', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const external = join(fixture.root, '外部资料.md');
    await writeFile(external, '附录');
    const body = `第一行 "标题"\n第二行 [附录](${formatHostFileLocator(external)})`;
    const fromFile = [...CARD_OPTIONS, '--body-file', 'proposal.md'];
    await app.writeFile('chat', 'proposal.md', '[设计稿](workspace:/方案.md)');
    expect((await app.cli('chat', runId, fromFile, 'standard', 'denied')).exitCode).toBe(77);
    await app.writeFile('chat', 'proposal.md', body);
    const id = await createCard('chat', runId, fromFile);
    expect((await app.decisions.readCard(id))?.proposal).toMatchObject({ body, materials: [
      { kind: 'file', title: '附录', href: decodeURI(formatHostFileLocator(external)), locator: formatHostFileLocator(external) },
    ] });
    expect((await app.cli('chat', runId, ['show', id])).stdout).toContain(body);
    for (const args of [CARD_OPTIONS, [...fromFile, '--body', '另一个版本'], [...CARD_OPTIONS, '--body-file', '../workspace.sqlite']]) {
      expect((await app.cli('chat', runId, args)).exitCode).toBe(2);
    }
  });
});

describe('决策卡：对话界面与工作台共用的 HTTP 接口', () => {
  it('读卡、取图、作答走同一份事实；重复作答带回已选定的卡，失败不透露内部信息', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    await app.writeFile('chat', 'shot.png', await fixture.image('red'));
    const id = await createCard('chat', runId, withBody('![截图](shot.png)'));
    const host = express().use(express.json()).use('/decisions', createConversationDecisionRouter(app.decisions));
    const server = host.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected a TCP address');
    const url = `http://127.0.0.1:${address.port}/decisions`;
    const post = (card: string, body: unknown) => fetch(`${url}/${card}/answer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    try {
      const { cards } = DecisionCardListSchema.parse(await (await fetch(`${url}?conversation_id=chat`)).json());
      await createCard('chat', runId, withBody('![另一张](shot.png)'));
      const inspect = vi.spyOn(app.materials, 'inspect');
      expect(await app.decisions.listAwaitingUser()).toMatchObject([
        { title: '首页改版方向', recommended_label: '紧凑版' }, { title: '首页改版方向' },
      ]);
      expect(inspect).not.toHaveBeenCalled();
      expect((await fetch(`${url}/dec_missing`)).status).toBe(404);
      expect(DecisionCardSchema.parse(await (await fetch(`${url}/${id}`)).json())).toEqual(cards[0]);
      expect(inspect).toHaveBeenCalledTimes(1);
      const material = cards[0].proposal.materials[0];
      if (material.kind !== 'image') throw new Error('expected an image');
      const image = await fetch(`${url}/${id}/images/${material.image.sha256}`);
      expect([image.status, image.headers.get('content-type')]).toEqual([200, 'image/png']);
      expect((await fetch(`${url}/${id}/images/${'0'.repeat(64)}`)).status).toBe(404);

      expect((await post(id, { option_id: 'compact' })).status).toBe(400);
      expect((await post('dec_missing', choose('compact'))).status).toBe(404);
      await app.writeFile('chat', 'shot.png', await fixture.image('blue'));
      const bounced = DecisionAnswerResponseSchema.parse(await (await post(id, choose('story'))).json());
      expect(bounced.outcome).toBe('materials_changed');
      const confirmed = await post(id, choose('story', bounced.card.materials_revision));
      expect(DecisionAnswerResponseSchema.parse(await confirmed.json()).outcome).toBe('accepted');
      expect(DecisionAnswerResponseSchema.parse(await (await post(id, choose('compact'))).json()))
        .toMatchObject({ outcome: 'already_answered', card: { answer: { option_id: 'story' } } });
      const none = await createCard('chat', runId);
      expect((await post(none, { option_id: null, note: ' ', materials_revision: null })).status).toBe(400);
      const request = { option_id: null, note: '原样保留首页。\n另外提供移动版。', materials_revision: null };
      expect(DecisionAnswerResponseSchema.parse(await (await post(none, request)).json())).toMatchObject({
        outcome: 'accepted', card: { answer: { option_id: null, note: request.note, answered_by: 'user' } },
      });
      app.close();
      const restarted = open();
      expect((await restarted.decisions.readCard(none))?.answer).toMatchObject({ option_id: null, note: request.note, answered_by: 'user' });
      expect(restarted.deliveries.list().find(row => row.id.endsWith(none))?.content).toContain(request.note);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});

describe('外部 Agent 经命令行提的卡', () => {
  async function createExternal(conversationId: string, name: string, argv = TEXT_CARD): Promise<string> {
    const created = await app.externalCli(conversationId, name, argv);
    expect(created).toMatchObject({ exitCode: 0, stderr: '' });
    const id = /dec_[0-9a-f]{12}/u.exec(created.stdout)?.[0];
    if (!id) throw new Error(`No card id in ${created.stdout}`);
    return id;
  }

  it('用户答复后不启动 Linnya 的模型，答复留到外部 Agent 换一段对话来读，读到后界面显示已读取', async () => {
    const id = await createExternal('tools-1', 'tool-1');
    expect(await app.decisions.listAwaitingUser()).toMatchObject([{ id, conversation_id: 'tools-1', project_id: fixture.projectId,
      external_sender: { entry: 'linnya_cli', name: 'Claude Code' } }]);

    const answered = await app.decisions.answerAsUser(id, { option_id: 'story', note: '保留旧标题', materials_revision: null });
    expect(answered).toMatchObject({ ok: true, value: { outcome: 'accepted',
      card: { external_sender: { name: 'Claude Code' }, answer: { option_id: 'story', delivery: 'pending' } } } });
    expect(app.deliveries.list()).toEqual([]);
    expect(app.deliveries.poked).toEqual([]);

    app.close();
    app = open();
    const pending = await app.externalCli('tools-2', 'tool-2', ['list']);
    expect(pending.stdout).toContain(id);
    // 列表只是提醒有答复，没有备注全文，不能算读过。
    expect((await app.decisions.readCard(id))?.answer?.delivery).toBe('pending');

    const before = app.changes.count;
    const shown = await app.externalCli('tools-2', 'tool-3', ['show', id]);
    for (const fact of ['叙事版', '保留旧标题', '由用户答复']) expect(shown.stdout).toContain(fact);
    expect((await app.decisions.readCard(id))?.answer?.delivery).toBe('delivered');
    expect(app.changes.count).toBeGreaterThan(before);
    expect((await app.externalCli('tools-2', 'tool-4', ['list'])).stdout).not.toContain(id);
    expect((await app.externalCli('tools-2', 'tool-5', ['list', '--all'])).stdout).toContain(id);
  });

  it('不能替用户作答或转交，也看不到、撤不掉对话里的 Agent 和别的项目提的卡', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    const inside = await createCard('chat', runId);
    const otherProject = createProjectLifecycle(app.db).create({ name: '另一个项目' });
    await app.startRun('elsewhere', 'tool-other', 'default', otherProject);
    const foreign = await createExternal('elsewhere', 'tool-other');
    const own = await createExternal('tools', 'tool-1');

    for (const argv of [['answer', own, '--option', 'compact'], ['forward', own, '--recommendation', '建议紧凑版']]) {
      expect(await app.externalCli('tools', 'tool-2', argv)).toMatchObject({ exitCode: 77 });
    }
    const list = (await app.externalCli('tools', 'tool-3', ['list', '--all'])).stdout;
    expect(list).toContain(own);
    // 即使借用提卡 Agent 自己那段对话，来源不同也不能动它的卡。
    for (const id of [inside, foreign]) {
      expect(list).not.toContain(id);
      expect(await app.externalCli('chat', 'tool-4', ['show', id])).toMatchObject({ exitCode: 1 });
      expect(await app.externalCli('chat', 'tool-5', ['withdraw', id])).toMatchObject({ exitCode: 1 });
      expect((await app.decisions.readCard(id))?.status).toBe('open');
    }
    expect((await app.cli('chat', runId, ['list', '--all'])).stdout).not.toContain(own);
  });

  it('引用工具对话目录里的图片可以提交，换一段对话仍能用新卡替换旧卡', async () => {
    await app.writeFile('tools-1', '首页.png', await fixture.image('red'));
    const first = await createExternal('tools-1', 'tool-1', withBody('![首页](首页.png)'));
    expect(await app.decisions.readCard(first)).toMatchObject({ material_states: ['current'] });
    const second = await createExternal('tools-2', 'tool-2', [...TEXT_CARD, '--replaces', first]);
    expect(await app.decisions.readCard(first)).toMatchObject({ status: 'replaced', replaced_by: second });
    expect(await app.decisions.listAwaitingUser()).toMatchObject([{ id: second }]);
  });

  it('在终端等答复：未答时只看到待决定，答复后拿到所选方案并记为已读取；对话里的 Agent 提的卡不能从这里等', async () => {
    const id = await createExternal('tools-1', 'tool-1');
    const read = (card: string) => controlDecisions(app.decisions, { schema_version: 1, command: 'decisions', action: 'read_external', id: card }).decision;
    expect(read(id)).toMatchObject({ status: 'open', answer: null });

    await userAnswer(id, { option_id: 'story', note: '保留旧标题', materials_revision: null });
    expect(read(id)).toMatchObject({ project_id: fixture.projectId, title: '首页改版方向', status: 'answered',
      answer: { option: { id: 'story', label: '叙事版' }, note: '保留旧标题' } });
    expect((await app.decisions.readCard(id))?.answer?.delivery).toBe('delivered');
    // 已读取只变一次，继续读不能让总览反复刷新。
    const changes = app.changes.count;
    read(id);
    expect(app.changes.count).toBe(changes);

    const none = await createExternal('tools-1', 'tool-2');
    await userAnswer(none, { option_id: null, note: '两个都不合适', materials_revision: null });
    expect(read(none)).toMatchObject({ status: 'answered', answer: { option: null, note: '两个都不合适' } });

    const { runId } = await app.startRun('chat', 'run-1');
    const inside = await createCard('chat', runId);
    for (const missing of [inside, 'dec_000000000000']) expect(() => read(missing)).toThrow(`No decision card ${missing}`);
  });

  it('借用被派出的对话提卡时直接归用户，主控看不到也不能代答', async () => {
    const lead = await app.startRun('lead', 'lead-run');
    fixture.delegate('lead', 'worker', '改首页');
    const id = await createExternal('worker', 'tool-1');
    expect(await app.decisions.listAwaitingUser()).toMatchObject([{ id }]);
    expect((await app.cli('lead', lead.runId, ['list'])).stdout).not.toContain(id);
    expect(await app.cli('lead', lead.runId, ['answer', id, '--option', 'compact'])).toMatchObject({ exitCode: 1 });
  });
});
