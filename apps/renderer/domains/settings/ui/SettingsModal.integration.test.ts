// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { CustomSelect, Modal } from '@linnya/renderer-ui';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import { useUIStore } from '@/shared/stores/ui';
import { clearSettingsContributionsForTest, registerSettingsContribution } from '../registry/settingsRegistry';
import SettingsModal from './SettingsModal.vue';
import SettingsPage from './kit/SettingsPage.vue';

let app: App | undefined;
let container: HTMLDivElement | undefined;
afterEach(() => { app?.unmount(); container?.remove(); clearSettingsContributionsForTest(); });

describe('设置页头所有权', () => {
  it('页面拥有标题和按钮时只呈现一个页头，切回普通设置页仍由壳层显示标题', async () => {
    clearSettingsContributionsForTest();
    registerSettingsContribution({ id: 'appearance', title: '外观', group: 'general', order: 0,
      component: defineComponent({ render: () => h('p', '外观设置') }) });
    registerSettingsContribution({ id: 'skills', title: 'Skill', group: 'agents', order: 1, headerMode: 'page',
      component: defineComponent({ render: () => h(SettingsPage, { title: '已安装的 Skill' }, {
        actions: () => h('button', '安装'), default: () => h('p', 'Skill 列表'),
      }) }) });
    const pinia = createPinia();
    useUIStore(pinia).openSettingsModal('skills');
    container = document.createElement('div'); document.body.append(container);
    app = createApp(SettingsModal); app.use(pinia); app.mount(container);
    await nextTick();
    expect(container.querySelectorAll('h2')).toHaveLength(1);
    expect(container.querySelector('h2')?.textContent).toBe('已安装的 Skill');
    expect(container.querySelector('.settings-page-header button')?.textContent).toBe('安装');
    container.querySelector<HTMLButtonElement>('[data-tab-id="appearance"]')?.click();
    await nextTick();
    expect(container.querySelectorAll('h2')).toHaveLength(1);
    expect(container.querySelector('.settings-page-title')?.textContent?.trim()).toBe('外观');
  });
});

describe('请求打开暂时不可用的设置页', () => {
  it('页面可用后切过去一次；用户之后自己翻走，不会因为别的页面变化被拉回来', async () => {
    clearSettingsContributionsForTest();
    const pluginReady = ref(false);
    const anotherReady = ref(false);
    const page = (text: string) => defineComponent({ render: () => h('p', text) });
    registerSettingsContribution({ id: 'appearance', title: '外观', group: 'general', order: 0, component: page('外观设置') });
    registerSettingsContribution({ id: 'plugin-page', title: '插件', group: 'document-types', order: 1,
      component: page('插件设置'), isAvailable: () => pluginReady.value });
    registerSettingsContribution({ id: 'another', title: '另一页', group: 'document-types', order: 2,
      component: page('另一页设置'), isAvailable: () => anotherReady.value });
    const pinia = createPinia();
    useUIStore(pinia).openSettingsModal('plugin-page');
    container = document.createElement('div'); document.body.append(container);
    app = createApp(SettingsModal); app.use(pinia); app.mount(container);
    await nextTick();
    const panelText = () => container?.querySelector('.settings-modal-panel-body p')?.textContent;
    expect(panelText()).toBe('外观设置');

    pluginReady.value = true;
    await nextTick();
    expect(panelText()).toBe('插件设置');

    container.querySelector<HTMLButtonElement>('[data-tab-id="appearance"]')?.click();
    await nextTick();
    anotherReady.value = true;
    await nextTick();
    expect(panelText()).toBe('外观设置');
  });
});

describe('请求打开暂时不可用的设置页', () => {
  it('页面可用后切过去一次；用户之后自己翻走，不会因为别的页面变化被拉回来', async () => {
    clearSettingsContributionsForTest();
    const pluginReady = ref(false);
    const anotherReady = ref(false);
    const page = (text: string) => defineComponent({ render: () => h('p', text) });
    registerSettingsContribution({ id: 'appearance', title: '外观', group: 'general', order: 0, component: page('外观设置') });
    registerSettingsContribution({ id: 'plugin-page', title: '插件', group: 'document-types', order: 1,
      component: page('插件设置'), isAvailable: () => pluginReady.value });
    registerSettingsContribution({ id: 'another', title: '另一页', group: 'document-types', order: 2,
      component: page('另一页设置'), isAvailable: () => anotherReady.value });
    const pinia = createPinia();
    useUIStore(pinia).openSettingsModal('plugin-page');
    container = document.createElement('div'); document.body.append(container);
    app = createApp(SettingsModal); app.use(pinia); app.mount(container);
    await nextTick();
    const panelText = () => container?.querySelector('.settings-modal-panel-body p')?.textContent;
    expect(panelText()).toBe('外观设置');

    pluginReady.value = true;
    await nextTick();
    expect(panelText()).toBe('插件设置');

    container.querySelector<HTMLButtonElement>('[data-tab-id="appearance"]')?.click();
    await nextTick();
    anotherReady.value = true;
    await nextTick();
    expect(panelText()).toBe('外观设置');
  });
});

describe('设置里的嵌套弹窗', () => {
  it('Escape 先关闭最上层的详情弹窗，再次 Escape 才关闭设置', async () => {
    clearSettingsContributionsForTest();
    const detailVisible = ref(false);
    registerSettingsContribution({ id: 'models', title: '对话模型', group: 'models', order: 0,
      component: defineComponent({ render: () => h(Modal, {
        isVisible: detailVisible.value,
        title: '模型详情',
        onClose: () => { detailVisible.value = false; },
      }) }) });
    const pinia = createPinia();
    const uiStore = useUIStore(pinia);
    uiStore.openSettingsModal('models');
    // 与 GlobalModals 一致：设置关闭即卸载。
    const Host = defineComponent({
      setup: () => () => (uiStore.settingsModalVisible ? h(SettingsModal) : null),
    });
    container = document.createElement('div'); document.body.append(container);
    app = createApp(Host); app.use(pinia); app.mount(container);
    await nextTick();

    detailVisible.value = true;
    await nextTick();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(detailVisible.value).toBe(false);
    expect(uiStore.settingsModalVisible).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(uiStore.settingsModalVisible).toBe(false);
  });

  it('开着下拉时第一次点遮罩只关下拉，再点一次才关闭设置', async () => {
    clearSettingsContributionsForTest();
    registerSettingsContribution({ id: 'appearance', title: '外观', group: 'general', order: 0,
      component: defineComponent({ render: () => h(CustomSelect, {
        modelValue: 'zh-CN',
        options: [{ value: 'zh-CN', text: '简体中文' }, { value: 'en', text: 'English' }],
      }) }) });
    const pinia = createPinia();
    const uiStore = useUIStore(pinia);
    uiStore.openSettingsModal('appearance');
    const Host = defineComponent({
      setup: () => () => (uiStore.settingsModalVisible ? h(SettingsModal) : null),
    });
    container = document.createElement('div'); document.body.append(container);
    app = createApp(Host); app.use(pinia); app.mount(container);
    await nextTick();

    const trigger = container.querySelector<HTMLButtonElement>('.select-trigger');
    trigger?.click();
    await nextTick();
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');

    // 真实点击先在遮罩上按下，再收到 click。
    const clickBackdrop = (): void => {
      const overlay = container?.querySelector('.settings-modal-overlay');
      overlay?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      overlay?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    clickBackdrop();
    await nextTick();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(uiStore.settingsModalVisible).toBe(true);

    clickBackdrop();
    await nextTick();
    expect(uiStore.settingsModalVisible).toBe(false);
  });
});

describe('设置窗已打开时的直达', () => {
  function mountWithPages(isKnowledgeAvailable = ref(true)) {
    clearSettingsContributionsForTest();
    const page = (text: string) => defineComponent({ render: () => h('p', text) });
    registerSettingsContribution({ id: 'appearance', title: '外观与语言', group: 'general', order: 0, component: page('外观内容') });
    registerSettingsContribution({ id: 'image-generation', title: '图片生成', group: 'models', order: 1, component: page('图片内容') });
    registerSettingsContribution({ id: 'knowledge-retrieval', title: '知识库检索', group: 'models', order: 2, component: page('知识库内容'),
      isAvailable: () => isKnowledgeAvailable.value });
    const pinia = createPinia();
    const uiStore = useUIStore(pinia);
    uiStore.openSettingsModal('image-generation');
    container = document.createElement('div'); document.body.append(container);
    app = createApp(SettingsModal); app.use(pinia); app.mount(container);
    const selected = () => container?.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-tab-id');
    return { uiStore, selected, isKnowledgeAvailable };
  }

  it('打开别的页立即切换；用户自己切走后，再次直达同一页仍然生效', async () => {
    const { uiStore, selected } = mountWithPages();
    await nextTick();
    expect(selected()).toBe('image-generation');

    uiStore.openSettingsModal('knowledge-retrieval');
    await nextTick();
    expect(selected()).toBe('knowledge-retrieval');

    container?.querySelector<HTMLButtonElement>('[data-tab-id="appearance"]')?.click();
    await nextTick();
    uiStore.openSettingsModal('knowledge-retrieval');
    await nextTick();
    expect(selected()).toBe('knowledge-retrieval');
  });

  it('插件停用使页面消失时，留在用户当前的页，不跳回最初直达的页', async () => {
    const { selected, isKnowledgeAvailable } = mountWithPages();
    await nextTick();
    container?.querySelector<HTMLButtonElement>('[data-tab-id="appearance"]')?.click();
    await nextTick();

    isKnowledgeAvailable.value = false;
    await nextTick();

    expect(container?.querySelector('[data-tab-id="knowledge-retrieval"]')).toBeNull();
    expect(selected()).toBe('appearance');
  });
});
