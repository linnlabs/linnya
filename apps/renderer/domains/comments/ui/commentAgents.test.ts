// @vitest-environment jsdom
import { createApp, h, nextTick, ref, type Component } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, expect, it } from 'vitest';
import type { CommentAgentDirectory } from '../definitions/commentAgents';
import CommentComposer from './CommentComposer.vue';

// jsdom 没有排版，键盘移动时滚进视野的调用是空的。
Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });

const AGENTS: CommentAgentDirectory = {
  choices: [
    { agentId: 'default', name: 'Linnya Agent', isDefault: true },
    { agentId: 'review', name: '审阅', isDefault: false },
    { agentId: 'research', name: '深度研究', isDefault: false },
  ],
  model: { modelId: 'model-1', reasoningEffort: null },
  modelMissingText: '暂无可用模型，请先添加。',
  nameAgent: agentId => (agentId === 'review' ? '审阅' : 'Linnya Agent'),
};

const cleanups: (() => void)[] = [];
function mount(root: Component) {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(root).use(createPinia());
  app.mount(host);
  cleanups.push(() => { app.unmount(); host.remove(); });
  return host;
}
/** 名单收起有退场过渡，多等几帧它才真正离开页面。 */
const settle = async () => {
  for (let frame = 0; frame < 3; frame += 1) await new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); });
  await nextTick();
};
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

const menuItems = () => [...document.querySelectorAll<HTMLElement>('.comment-agent-menu__portal [role="option"], .comment-agent-menu__portal [role="menuitem"]')];
const menuTexts = () => menuItems().map(item => item.textContent?.replace(/\s+/g, ' ').trim());

function mountComposer(mode: 'new' | 'reply' | 'edit' = 'reply') {
  const body = ref('');
  const events = { submits: [] as string[], cancels: 0, picks: [] as string[] };
  const host = mount(() => h(CommentComposer, {
    modelValue: body.value, mode, agents: AGENTS.choices,
    'onUpdate:modelValue': (value: string) => { body.value = value; },
    onSubmit: (value: string) => events.submits.push(value),
    onCancel: () => { events.cancels += 1; },
    onPickAgent: (agentId: string) => events.picks.push(agentId),
  }));
  const textarea = host.querySelector('textarea')!;
  return {
    body, events, textarea,
    async type(value: string, caret = value.length) {
      textarea.value = value;
      textarea.setSelectionRange(caret, caret);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    },
    async press(key: string, init: KeyboardEventInit = {}) {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
      await settle();
    },
  };
}

it('打 @ 弹出名单，默认的排第一并写明；接着打字过滤，没有匹配就收起', async () => {
  const input = mountComposer();
  expect(input.textarea.placeholder).toBe('回复，或输入 @ 交给 Agent');
  await input.type('核对一下 @');
  expect(menuTexts()).toEqual(['Linnya Agent默认', '审阅', '深度研究']);
  await input.type('核对一下 @研究');
  expect(menuTexts()).toEqual(['深度研究']);
  await input.type('核对一下 @没有这个人');
  expect(menuItems()).toEqual([]);
  await input.type('写信给 a@');
  expect(menuItems()).toEqual([]);
});

it('↑↓ 移动，回车和 Tab 选中写成普通文字，不发送；已经有一个时再打 @ 不弹，删掉后又能弹', async () => {
  const input = mountComposer();
  await input.type('请 @ 核对', 3);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.press('ArrowUp');
  await input.press('Enter');
  expect(input.body.value).toBe('请 @审阅 核对');
  expect(input.textarea.selectionStart).toBe('请 @审阅 '.length);
  expect(input.events).toMatchObject({ submits: [], picks: ['review'] });
  expect(menuItems()).toEqual([]);

  await input.type('请 @审阅 核对 @');
  expect(menuItems()).toEqual([]);
  await input.type('请核对 @');
  await input.press('Tab');
  expect(input.body.value).toBe('请核对 @Linnya Agent ');
  await input.press('Enter');
  expect(input.events.submits).toEqual(['请核对 @Linnya Agent']);
});

it('Esc 只收起名单，不关输入框，接着打字不再弹；输入法组字时按键不归名单；鼠标点选不丢焦点', async () => {
  const input = mountComposer();
  input.textarea.focus();
  await input.type('@');
  await input.press('Enter', { isComposing: true });
  expect(input.body.value).toBe('@');
  expect(menuItems()).toHaveLength(3);
  await input.press('Escape');
  expect(menuItems()).toEqual([]);
  expect(input.events.cancels).toBe(0);
  await input.type('@审');
  expect(menuItems()).toEqual([]);

  await input.type('');
  await input.type('@');
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  menuItems()[1].dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  menuItems()[1].click();
  await settle();
  expect(input.body.value).toBe('@审阅 ');
  expect(document.activeElement).toBe(input.textarea);
});

it('修改旧评论时打 @ 不弹', async () => {
  const input = mountComposer('edit');
  await input.type('@');
  expect(menuItems()).toEqual([]);
});
