// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, type App } from 'vue';
import HeaderPane from './HeaderPane.vue';

vi.mock('@/domains/conversation/ui/useConversationLocalization', () => ({
  useConversationLocalization: () => ({
    conversationMessage: (key: string) => key,
  }),
}));

vi.mock('../composables/useLayoutLocalization', () => ({
  useLayoutLocalization: () => ({
    layoutMessage: (key: string) => key,
  }),
}));

const mountedApps: Array<{ readonly app: App; readonly host: HTMLDivElement }> = [];

function mountHeaderPane(props: {
  readonly breadcrumbs: readonly string[];
  readonly canReturnToParent: boolean;
  readonly onReturnToParent?: () => void;
}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => h(HeaderPane, {
      side: 'main',
      documentProjectId: null,
      breadcrumbs: props.breadcrumbs,
      canReturnToParent: props.canReturnToParent,
      isConversation: false,
      showHistory: false,
      historyOpen: false,
      canToggleTimeline: false,
      timelineCollapsed: true,
      timelineTooltip: 'Timeline',
      showDocumentMenu: false,
      documentMenuOpen: false,
      onReturnToParent: props.onReturnToParent,
    }),
  });
  app.mount(host);
  mountedApps.push({ app, host });
  return host;
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const mounted = mountedApps.pop();
    mounted?.app.unmount();
    mounted?.host.remove();
  }
});

describe('HeaderPane breadcrumb parent action', () => {
  it('子任务详情面包屑首段渲染原生按钮、保留返回可访问名称并在点击时触发 return-to-parent', () => {
    let returned = 0;
    const host = mountHeaderPane({
      breadcrumbs: ['父对话标题', '子任务标题'],
      canReturnToParent: true,
      onReturnToParent: () => { returned += 1; },
    });

    const parentButton = host.querySelector('.breadcrumb-segment--parent-action');
    expect(parentButton).toBeInstanceOf(HTMLButtonElement);
    expect((parentButton as HTMLButtonElement).type).toBe('button');
    expect(parentButton?.getAttribute('aria-label')).toBe('conversation.tool.subrunDetail.back');
    expect(parentButton?.textContent?.trim()).toBe('父对话标题');

    (parentButton as HTMLButtonElement).click();
    expect(returned).toBe(1);

    const segments = host.querySelectorAll('.breadcrumb-segment');
    expect(segments).toHaveLength(2);
    expect(segments[1]?.tagName).toBe('SPAN');
    expect(segments[1]?.textContent?.trim()).toBe('子任务标题');
  });

  it('不可返回父级时首段不渲染按钮', () => {
    const host = mountHeaderPane({
      breadcrumbs: ['普通对话'],
      canReturnToParent: false,
    });

    expect(host.querySelector('.breadcrumb-segment--parent-action')).toBeNull();
    const segment = host.querySelector('.breadcrumb-segment');
    expect(segment?.tagName).toBe('SPAN');
    expect(segment?.textContent?.trim()).toBe('普通对话');
  });
});
