// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { createApp, defineComponent, h, nextTick, shallowRef, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationFileLocatorSchema, conversationVisualTurnIdFromUserMessageId } from '@app/schemas';
import type { DecisionAnswerResponse, DecisionCard as DecisionCardFact, DecisionMaterial } from '@app/schemas/conversation-decisions';
import type { BaseMessage } from '../../../types';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import {
  createTestAnswerMessage, createTestHostNotificationMessage, createTestUserMessage,
} from '../../../testing/functions/createConversationTestMessage';
import { projectConversationVisualRows } from '../../../ui/conversationView/logic/projectConversationVisualRows';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import { insertDecisionCardRows } from '../functions/insertDecisionCardRows';
import { useDecisionCardRows } from '../orchestration/useDecisionCardRows';
import { registerDecisionCardPort } from '../registry/decisionCardPort';
import ConversationDecisionCards from '../ui/ConversationDecisionCards.vue';

function card(patch: Partial<DecisionCardFact> = {}): DecisionCardFact {
  return {
    id: 'dec_1', conversation_id: 'worker', project_id: 'project', run_id: 'run-1', created_at: 1,
    status: 'open', responsible: 'user', replaced_by: null, external_sender: null, agent_id: null, forward: null, answer: null, material_states: [], materials_revision: 'initial',
    proposal: {
      title: '选择列表布局', body: '调整列表行高。现在一屏只能看到六行。',
      options: [{ id: 'compact', label: '紧凑', detail: '一屏十二行' }, { id: 'roomy', label: '宽松', detail: null }],
      recommended_option_id: 'compact', meanwhile: null, materials: [],
    },
    ...patch,
  };
}

const file = (href: string) => ({
  kind: 'file', href, title: href, locator: ConversationFileLocatorSchema.parse(`conversation:/${href}`), sha256: 'a'.repeat(64),
} as const);
const image = (href: string, sha: string) => ({
  kind: 'image', href, title: '', image: { path: `conversation:/${href}`, sha256: sha.repeat(64) },
} as const);
const linkedDocument = { kind: 'document', href: 'workspace:/说明', title: '说明', node_id: 'doc', path: 'workspace:/说明', version: '1' } as const;
const withBody = (body: string, materials: DecisionMaterial[]) => ({ ...card().proposal, body, materials });
const links = (host: HTMLElement) => [...host.querySelectorAll<HTMLAnchorElement>('.decision-card__body a')];

const answered = (optionId: string, delivery: 'pending' | 'delivered'): Partial<DecisionCardFact> => ({
  status: 'answered', answer: { option_id: optionId, note: null, answered_by: 'user', answered_at: 2, delivery },
});

function rowsOf(messages: readonly BaseMessage[]): ConversationVisualRow[] {
  const visualTurnId = conversationVisualTurnIdFromUserMessageId('user-1');
  const turnContext = { id: visualTurnId, userMessageId: 'user-1', sourceMessageIds: messages.map(item => item.id) };
  return messages.map((payload, index): ConversationVisualRow => ({
    key: payload.id, kind: 'message', estimatedHeight: 10, visualTurnId, turnContext, role: payload.role, bounded: false, payload,
    isTurnStart: index === 0, isTurnEnd: index === messages.length - 1,
  }));
}
const user = createTestUserMessage({ id: 'user-1', content: '改列表', timestamp: 0, metadata: { run_id: 'run-1' } });
const reply = (id: string) => createTestAnswerMessage({ id, content: id, timestamp: 1, metadata: { run_id: 'run-1' } });

let served: DecisionCardFact[];
let notify: () => void;
let port: DecisionCardPort;
const answer = vi.fn<DecisionCardPort['answer']>();
const apps: App[] = [];

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await nextTick();
}

/** 对话里真实的读取、存放与显示；`visible` 为 false 等同滚出视口后被卸载。 */
async function mountConversation(conversationId: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const rows = shallowRef(rowsOf([user, reply('answer-1')]));
  const visible = shallowRef(true);
  const app = createApp(defineComponent({
    setup() {
      const { rows: display } = useDecisionCardRows({ conversationId: () => conversationId, rows });
      return () => h('div', display.value.map(row => row.kind === 'decision-cards' && visible.value
        ? h(ConversationDecisionCards, { key: row.key, cards: row.cards, conversationId })
        : h('p', { key: row.key }, row.key)));
    },
  }));
  app.use(createPinia());
  app.mount(host);
  apps.push(app);
  await settle();
  return { host, rows, visible };
}

const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[type="submit"]');
const choose = (host: HTMLElement, id: string) => host.querySelector<HTMLInputElement>(`input[value="${id}"]`)?.click();
async function submit(host: HTMLElement): Promise<void> {
  button(host)?.click();
  await settle();
}

beforeEach(() => {
  served = [card()];
  notify = () => undefined;
  answer.mockReset();
  port = {
    list: async () => served,
    read: async () => served[0],
    answer,
    loadImage: async () => null,
    watch(onChange) {
      notify = onChange;
      return () => undefined;
    },
    openDocument: async () => undefined,
    openFile: async () => 'opened',
  };
  registerDecisionCardPort(port);
});

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount());
  document.body.innerHTML = '';
});

describe('对话里的决策卡', () => {
  it('默认落在推荐项；写下的选择和说明滚出视口再回来仍在，提交后显示选了什么和送达状态', async () => {
    const { host, visible } = await mountConversation('worker');
    expect(button(host)?.textContent).toContain('选定“紧凑”');
    choose(host, 'roomy');
    const note = host.querySelector('textarea');
    if (!note) throw new Error('missing note');
    note.value = '标题再大一点';
    note.dispatchEvent(new Event('input'));
    visible.value = false;
    await settle();
    visible.value = true;
    await settle();
    expect(host.querySelector('textarea')?.value).toBe('标题再大一点');

    const accepted: DecisionAnswerResponse = { outcome: 'accepted', card: card(answered('roomy', 'pending')) };
    answer.mockResolvedValue(accepted);
    await submit(host);
    expect(answer).toHaveBeenCalledExactlyOnceWith('dec_1', {
      option_id: 'roomy', note: '标题再大一点', materials_revision: null,
    });
    expect(host.textContent).toContain('你选定了 宽松');
    expect(host.textContent).toContain('正在送达');
    expect(button(host)).toBeNull();

    served = [card(answered('roomy', 'delivered'))];
    notify();
    await settle();
    expect(host.textContent).toContain('已送达');
  });

  it('几个方案都不合适：写明要求才能提交，处理完显示没有选用和写下的要求', async () => {
    const { host } = await mountConversation('worker');
    choose(host, '');
    await settle();
    expect(button(host)?.disabled).toBe(true);
    const note = host.querySelector('textarea');
    if (!note) throw new Error('missing note');
    note.value = '两种都太挤，按现在的行高只加分隔线';
    note.dispatchEvent(new Event('input'));
    await settle();
    answer.mockResolvedValue({ outcome: 'accepted', card: card({
      status: 'answered',
      answer: { option_id: null, note: note.value, answered_by: 'user', answered_at: 2, delivery: 'pending' },
    }) });
    await submit(host);
    expect(answer).toHaveBeenCalledExactlyOnceWith('dec_1', {
      option_id: null, note: '两种都太挤，按现在的行高只加分隔线', materials_revision: null,
    });
    expect(host.textContent).toContain('你没有选用这些方案');
    expect(host.textContent).toContain('两种都太挤');
  });

  it('外部 Agent 提的卡：写明是谁提的，选定后说明它还没读取、怎么让它继续，读到后改为已读取', async () => {
    const external = { external_sender: { entry: 'linnya_cli', name: 'Codex' } } as const;
    served = [card(external)];
    const { host } = await mountConversation('worker');
    expect(host.querySelector('.decision-card__status')?.textContent).toContain('Codex 提出');
    choose(host, 'roomy');
    await settle();
    answer.mockResolvedValue({ outcome: 'accepted', card: card({ ...external, ...answered('roomy', 'pending') }) });
    await submit(host);
    expect(host.textContent).toContain('等待 Codex 读取');

    served = [card({ ...external, ...answered('roomy', 'delivered') })];
    notify();
    await settle();
    expect(host.textContent).toContain('Codex 已读取');
  });

  it('说明里的链接点开就看：文件和文档走各自的打开方式，不能直接打开的说明已在文件夹中显示，已删除的点不动', async () => {
    const openFile = vi.fn<DecisionCardPort['openFile']>().mockResolvedValueOnce('opened').mockResolvedValueOnce('revealed');
    const openDocument = vi.fn<DecisionCardPort['openDocument']>().mockResolvedValue(undefined);
    registerDecisionCardPort({ ...port, openFile, openDocument });
    served = [card({
      proposal: withBody(
        '看[新版预览](./preview.html)、[脚本](build.sh)、[旧稿](old.html)和[说明](workspace:/说明)，参考[线上版](https://preview.example.com/a)。',
        [file('preview.html'), file('build.sh'), file('old.html'), linkedDocument],
      ),
      material_states: ['current', 'current', 'missing', 'changed'],
    })];
    const { host } = await mountConversation('worker');
    expect(links(host).map(item => item.textContent?.trim())).toEqual([
      '新版预览', '脚本', '旧稿已不存在', '说明', '线上版',
    ]);
    // 变过的材料只在作答处点名一次，不在正文里插小字。
    expect(host.querySelector('.decision-card__warning')?.textContent).toMatch(/“old\.html”.*“说明”/u);
    for (const item of links(host).slice(0, 4)) item.click();
    await settle();
    expect(openFile.mock.calls.map(([target]) => target)).toEqual([
      { conversationId: 'worker', locator: 'conversation:/preview.html' },
      { conversationId: 'worker', locator: 'conversation:/build.sh' },
    ]);
    expect(openDocument).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', projectId: 'project', label: '说明' });
    expect(host.textContent).toContain('已在文件夹中显示');
    expect(links(host)[4].href).toBe('https://preview.example.com/a');
  });

  it('别的卡有变化时重读列表，已加载的图片不重新取、不闪', async () => {
    const withImage = () => card({ proposal: withBody('![新行高](after.png)', [image('after.png', 'a')]), material_states: ['current'] });
    const loadImage = vi.fn(async () => null);
    registerDecisionCardPort({ ...port, loadImage });
    served = [withImage()];
    await mountConversation('worker');
    expect(loadImage).toHaveBeenCalledTimes(1);

    served = [withImage()];
    notify();
    await settle();
    expect(loadImage).toHaveBeenCalledTimes(1);

    served = [{ ...withImage(), material_states: ['changed'], materials_revision: 'second' }];
    notify();
    await settle();
    expect(loadImage).toHaveBeenCalledTimes(2);
  });

  it('同一段里的两张图显示成前后对比，夹着文字或多于两张时依次排列', async () => {
    const materials = [image('a.png', 'a'), image('b.png', 'b')];
    served = [card({ proposal: withBody('![旧版](a.png) ![新版](b.png)', materials), material_states: ['current', 'current'] })];
    const { host } = await mountConversation('worker');
    expect(host.querySelectorAll('.decision-comparison')).toHaveLength(1);
    expect(host.textContent).toContain('旧版');

    served = [card({ proposal: withBody('![旧版](a.png)\n\n![新版](b.png)', materials), material_states: ['current', 'current'] })];
    notify();
    await settle();
    expect(host.querySelectorAll('.decision-comparison')).toHaveLength(0);
    expect(host.querySelectorAll('.decision-material')).toHaveLength(2);
  });

  it('正文里没有固定的网络图片显示成链接，点开前不请求', async () => {
    served = [card({ proposal: withBody('参考 ![线上截图](https://example.org/p.png) 的排版', []) })];
    const { host } = await mountConversation('worker');
    expect(host.querySelector('.decision-card__body img')).toBeNull();
    expect(links(host).map(item => [item.textContent?.trim(), item.href])).toEqual([['线上截图', 'https://example.org/p.png']]);
  });

  it('材料变过先退回重看，再次提交才算确认', async () => {
    const proposal = withBody('见[说明](workspace:/说明)。', [linkedDocument]);
    served = [card({ proposal, material_states: ['current'] })];
    const { host } = await mountConversation('worker');
    answer.mockResolvedValueOnce({ outcome: 'materials_changed', card: card({ proposal, material_states: ['changed'], materials_revision: 'seen' }) });
    await submit(host);
    expect(host.textContent).toContain('请重新查看后再决定');
    expect(button(host)?.textContent).toContain('仍然选定“紧凑”');
    answer.mockResolvedValueOnce({
      outcome: 'accepted', card: card({ proposal, material_states: ['changed'], ...answered('compact', 'pending') }),
    });
    await submit(host);
    expect(answer.mock.calls.map(([, request]) => request.materials_revision)).toEqual([null, 'seen']);
    expect(host.textContent).toContain('你选定了 紧凑');
  });

  it('已经提示变化的对比图又变了，退回后重新取图并只确认最新版本', async () => {
    const changed = (revision: string) => card({
      proposal: withBody('![改前](a.png) ![改后](b.png)', [image('a.png', 'a'), image('b.png', 'b')]), material_states: ['changed', 'changed'], materials_revision: revision,
    });
    const loadImage = vi.fn(async () => null);
    registerDecisionCardPort({ ...port, loadImage });
    served = [changed('first')];
    const { host } = await mountConversation('worker');
    expect(loadImage).toHaveBeenCalledTimes(2);
    answer.mockResolvedValueOnce({ outcome: 'materials_changed', card: changed('second') });
    await submit(host);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(loadImage).toHaveBeenCalledTimes(4);
    answer.mockResolvedValueOnce({ outcome: 'accepted', card: { ...changed('second'), ...answered('compact', 'pending') } });
    await submit(host);
    expect(answer.mock.calls.map(([, request]) => request.materials_revision)).toEqual(['first', 'second']);
  });

  it('另一个窗口先答了：显示已选定的那个，并说明这次没有生效；提交失败时卡片仍可重试', async () => {
    const { host } = await mountConversation('worker');
    answer.mockRejectedValueOnce(new Error('offline'));
    button(host)?.focus();
    await submit(host);
    expect(host.textContent).toContain('提交失败');
    // 没提交成，键盘焦点还在按钮上；提交成了按钮消失，落在卡片标题上，不掉回页面开头。
    expect(document.activeElement).toBe(button(host));
    answer.mockResolvedValueOnce({ outcome: 'already_answered', card: card(answered('roomy', 'pending')) });
    await submit(host);
    expect(host.textContent).toContain('你选定了 宽松');
    expect(host.textContent).toContain('你的选择没有生效');
    expect(document.activeElement).toBe(host.querySelector('.decision-card__title'));
  });

  it('运行还在继续时卡片已在本轮末尾，新步骤只排到它前面，正在写的说明不丢焦点', async () => {
    const { host, rows } = await mountConversation('worker');
    const note = host.querySelector('textarea');
    note?.focus();
    rows.value = rowsOf([user, reply('answer-1'), reply('answer-2')]);
    await settle();
    expect(host.querySelector('textarea')).toBe(note);
    expect(document.activeElement).toBe(note);
    expect([...host.firstElementChild?.children ?? []].map(item => item.textContent?.slice(0, 8)).slice(0, 3))
      .toEqual(['user-1', 'answer-1', 'answer-2']);
  });

  it('历史卡落在窗口外时只需遍历一次消息身份，当前卡跟在所属运行最后一轮', () => {
    let reads = 0;
    const rows = rowsOf([user, reply('last')]).map(row => {
      if (row.kind !== 'message') return row;
      return { ...row, get payload() { reads += 1; return row.payload; } };
    });
    const history = Array.from({ length: 40 }, (_, i) => card({ id: `old${i}`, run_id: `old-run-${i}` }));
    const result = insertDecisionCardRows({ rows, cards: [...history, card()], conversationId: 'worker', previousRows: new Map() });
    expect(result[result.length - 1]).toMatchObject({ kind: 'decision-cards', cards: [{ id: 'dec_1' }] });
    expect(reads).toBeLessThanOrEqual(rows.length * 2);
  });

  it('主控之后又被叫醒几轮，卡片仍留在转交它的那一轮末尾', () => {
    const woken = (id: string, runId: string) => [
      createTestHostNotificationMessage({ id, metadata: { run_id: runId, delivery: 'run_start', opens_turn: true } }),
      createTestAnswerMessage({ id: `${id}-answer`, metadata: { run_id: runId } }),
    ];
    const rows = insertDecisionCardRows({
      rows: projectConversationVisualRows([user, reply('a1'), ...woken('n2', 'run-2'), ...woken('n3', 'run-3')]),
      cards: [card({ conversation_id: 'lead', run_id: 'run-2' })], conversationId: 'lead', previousRows: new Map(),
    });
    expect(rows.map(row => (row.kind === 'message' ? row.payload.id : row.kind)))
      .toEqual(['user-1', 'a1', 'n2', 'n2-answer', 'decision-cards', 'n3', 'n3-answer']);
  });

  it('转交的卡在主控对话里跟着转交它的那轮显示，并带主控的建议', async () => {
    served = [card({
      run_id: 'worker-run',
      forward: { conversation_id: 'lead', run_id: 'run-1', recommendation: '选紧凑，列表很长', forwarded_at: 2 },
    })];
    const { host } = await mountConversation('lead');
    expect(host.textContent).toContain('来自派出的对话');
    expect(host.textContent).toContain('选紧凑，列表很长');
    // 提出它的运行不在这段已加载的内容里时，不找别的位置硬放。
    expect(insertDecisionCardRows({
      rows: rowsOf([user]), cards: [card({ run_id: 'other' })], conversationId: 'worker', previousRows: new Map(),
    })).toHaveLength(1);
  });
});
