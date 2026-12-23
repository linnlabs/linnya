// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomAgentDraft } from '../definitions/customAgentDraft';

vi.mock('./CustomAgentEditorSidebar.vue', () => ({ default: { template: '<aside />' } }));
vi.mock('./CustomAgentMoreMenu.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/domains/icon-library', () => ({
  EntityAvatar: { template: '<div />' },
  EntityIconPicker: { template: '<div />' },
}));

import CustomAgentEditor from './CustomAgentEditor.vue';

const validDraft: CustomAgentDraft = {
  name: '审稿',
  description: '检查文稿',
  systemPrompt: '你是编辑',
  icon: { kind: 'text', text: '审' },
  color: { background: 'blue', tone: 'soft', glyph: null },
  skillsMode: 'all',
  selectedSkills: [],
  model: { kind: 'inherit' },
  permissionCap: 'inherit',
  invocable: true,
  canDelegate: false,
  projectIds: [],
};

async function flush(): Promise<void> {
  await Promise.resolve();
  await nextTick();
}

describe('CustomAgentEditor 试聊按钮', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  function mount(overrides: Partial<{
    draft: CustomAgentDraft;
    isNew: boolean;
    isDirty: boolean;
    saving: boolean;
  }> = {}) {
    const emitted: Array<{ type: string }> = [];
    const state = reactive({
      draft: validDraft,
      isNew: false,
      isDirty: false,
      detail: null,
      saving: false,
      serverErrors: {},
      projects: [],
      ...overrides,
    });
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(CustomAgentEditor, {
        ...state,
        onRequestTryChat: () => emitted.push({ type: 'try-chat' }),
        onSave: () => emitted.push({ type: 'save' }),
      }),
    });
    app.use(createPinia());
    app.mount(host);
    return { app, host, emitted, state };
  }

  it('编辑已有 Agent 时显示试聊按钮，按是否有改动切换文案，保存中禁用', async () => {
    const { app, host, state } = mount();
    await flush();
    const button = () => host.querySelector<HTMLButtonElement>('[data-testid="custom-agent-try-chat"]')!;
    expect(button().textContent?.trim()).toBe('试聊');
    state.isDirty = true;
    await flush();
    expect(button().textContent?.trim()).toBe('保存并试聊');
    state.saving = true;
    await flush();
    expect(button().disabled).toBe(true);
    app.unmount();
    host.remove();

    const hidden = mount({ isNew: true });
    await flush();
    expect(hidden.host.querySelector('[data-testid="custom-agent-try-chat"]')).toBeNull();
    hidden.app.unmount();
    hidden.host.remove();
  });

  it('有改动且校验不过时不发事件；校验通过后发出事件', async () => {
    const { app, host, emitted, state } = mount({
      isDirty: true,
      draft: { ...validDraft, name: '' },
    });
    await flush();
    host.querySelector<HTMLButtonElement>('[data-testid="custom-agent-try-chat"]')!.click();
    await flush();
    expect(emitted).toEqual([]);

    state.draft = validDraft;
    await flush();
    host.querySelector<HTMLButtonElement>('[data-testid="custom-agent-try-chat"]')!.click();
    await flush();
    expect(emitted).toEqual([{ type: 'try-chat' }]);
    app.unmount();
    host.remove();
  });

  it('没有改动时直接发出试聊事件', async () => {
    const { app, host, emitted } = mount({ isDirty: false });
    await flush();
    host.querySelector<HTMLButtonElement>('[data-testid="custom-agent-try-chat"]')!.click();
    await flush();
    expect(emitted).toEqual([{ type: 'try-chat' }]);
    app.unmount();
    host.remove();
  });
});
