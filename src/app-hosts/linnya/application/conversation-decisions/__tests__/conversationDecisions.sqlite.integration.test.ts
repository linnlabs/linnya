import express from 'express';
import { DecisionAnswerResponseSchema, DecisionCardListSchema, DecisionCardSchema } from '@app/schemas/conversation-decisions';
import { createConversationDecisionRouter } from 'src/features/conversation/decisions/conversationDecisionRouter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDecisionFixture } from './decisionFixture';

type Fixture = Awaited<ReturnType<typeof createDecisionFixture>>;
type App = ReturnType<Fixture['open']>;

const TEXT_CARD = ['create', '--title', '首页改版方向', '--change', '调整首页首屏', '--reason', '现有首屏没有说明产品用途',
  '--option', 'compact=紧凑版', '--option', 'story=叙事版', '--option-detail', 'story=首屏更高，先讲故事', '--recommend', 'compact'];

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

async function userAnswer(id: string, request = choose('compact'), target = app) {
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

describe('决策卡：材料', () => {
  it('图片被改写后先退回重看，确认后才收下；看到的图与提卡时不同就不再给出', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    await app.writeFile('chat', 'before.png', await fixture.image('red'));
    await app.writeFile('chat', 'shots/after.png', await fixture.image('green'));
    const id = await createCard('chat', runId, [...TEXT_CARD, '--compare', '首页=before.png|shots/after.png']);
    const [card] = await app.decisions.listForConversation('chat');
    expect(card.material_states).toEqual(['current']);
    const material = card.proposal.materials[0];
    if (material.kind !== 'comparison') throw new Error('expected a comparison');
    expect(material.after.path).toBe('conversation:/shots/after.png');
    expect((await app.decisions.readImage(id, material.after.sha256))?.mediaType).toBe('image/png');
    expect(await app.decisions.readImage(id, 'f'.repeat(64))).toBeNull();

    await app.writeFile('chat', 'shots/after.png', await fixture.image('blue'));
    expect(await app.decisions.readImage(id, material.after.sha256)).toBeNull();
    const bounced = await userAnswer(id);
    expect(bounced).toMatchObject({ outcome: 'materials_changed', card: { status: 'open', material_states: ['changed'] } });
    await app.writeFile('chat', 'before.png', await fixture.image('yellow'));
    const retry = await userAnswer(id, choose('compact', bounced.card.materials_revision));
    expect(retry).toMatchObject({ outcome: 'materials_changed', card: { material_states: ['changed'], answer: null } });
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
    const id = await createCard('chat', runId, [...TEXT_CARD, '--compare', '对比=a.png|b.png']);
    const [card] = await app.decisions.listForConversation('chat');
    const material = card.proposal.materials[0];
    if (material.kind !== 'comparison') throw new Error('expected a comparison');
    await app.writeFile('chat', 'a.png', await fixture.image('green'));
    expect((await app.decisions.readImage(id, material.after.sha256))?.mediaType).toBe('image/png');
    await app.writeFile('chat', 'b.png', await fixture.image('blue'));
    expect(await app.decisions.readImage(id, material.after.sha256)).toBeNull();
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
    const id = await createCard('chat', runId, [...TEXT_CARD, '--document', 'workspace:/方案.md']);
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
    const id = await createCard('worker', 'worker-run', [...TEXT_CARD, '--image', '示例=a.png']);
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
    const id = await createCard('worker', 'worker-run', [...TEXT_CARD, '--image', '示例=a.png']);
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

  it('长文字从工作目录的 JSON 文件读入，引号和换行不经过 Shell；目录外的文件读不到', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    await app.writeFile('chat', 'proposal.json', JSON.stringify({
      title: '标题含 "引号"', change: '第一行\n第二行', reason: '原因', meanwhile: '先做正文',
      options: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙', detail: '更慢' }], recommend: 'a',
    }));
    await createCard('chat', runId, ['create', '--file', 'proposal.json']);
    expect((await app.decisions.listForConversation('chat'))[0].proposal).toMatchObject({
      title: '标题含 "引号"', change: '第一行\n第二行', meanwhile: '先做正文', recommended_option_id: 'a',
    });
    const outside = await app.cli('chat', runId, ['create', '--file', `${fixture.root}/workspace.sqlite`]);
    expect(outside).toMatchObject({ exitCode: 2, stdout: '' });
    const missing = await app.cli('chat', runId, [...TEXT_CARD, '--image', '截图=nowhere.png']);
    expect(missing.exitCode).toBe(2);
    expect(`${outside.stderr}${missing.stderr}`).not.toContain(`${fixture.root}/v1`);
  });
});

describe('决策卡：对话界面与工作台共用的 HTTP 接口', () => {
  it('读卡、取图、作答走同一份事实；重复作答带回已选定的卡，失败不透露内部信息', async () => {
    const { runId } = await app.startRun('chat', 'run-1');
    await app.writeFile('chat', 'shot.png', await fixture.image('red'));
    const id = await createCard('chat', runId, [...TEXT_CARD, '--image', '截图=shot.png']);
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
      await createCard('chat', runId, [...TEXT_CARD, '--image', '另一张=shot.png']);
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
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});
