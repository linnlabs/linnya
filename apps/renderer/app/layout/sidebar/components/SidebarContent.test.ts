// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, reactive } from 'vue';
import { describe, expect, it, vi } from 'vitest';

let groupMountCount = 0;

vi.mock('@/domains/conversation/ui/SidebarChatList.vue', () => ({
  default: defineComponent({
    name: 'SidebarChatListStub',
    props: { active: { type: Boolean, default: true } },
    setup(props) {
      return () => h('div', { class: 'sidebar-chat-list-stub', 'data-active': String(props.active) });
    },
  }),
}));

vi.mock('@/app/layout/sidebar/components/SidebarProjectGroup.vue', () => ({
  default: defineComponent({
    name: 'SidebarProjectGroupStub',
    props: { project: { type: Object, required: true } },
    setup(props) {
      groupMountCount += 1;
      return () => h('div', { class: 'sidebar-project-group', 'data-project-id': props.project.id });
    },
  }),
}));

vi.mock('@/domains/workspace/ui/sidebar', () => ({
  FileTreeView: defineComponent({
    name: 'FileTreeViewStub',
    setup: () => () => h('div', { class: 'file-tree-stub' }),
  }),
}));

import SidebarContent from './SidebarContent.vue';
import type { Project } from '@/domains/workspace/store';

describe('SidebarContent 项目与主列表切换保活', () => {
  it('从项目返回主列表时不销毁重建项目节点，并恢复主列表滚动位置', async () => {
    groupMountCount = 0;
    const projects: Project[] = Array.from({ length: 20 }, (_, index) => ({
      id: `project-${index + 1}`,
      name: `Project ${index + 1}`,
    } as Project));

    const state = reactive({
      sidebarNav: 'list' as 'list' | 'project',
      sidebarMode: 'chat' as 'chat' | 'files',
      currentScope: { kind: 'project', projectId: 'project-1' } as const,
      showAssistantHistory: false,
      projects,
      isWorkspaceScene: true,
      projectChatSearchQuery: '',
      projectTree: [],
      filteredProjectTree: [],
      currentProjectName: 'Project 1',
      isFilteringProjectFiles: false,
      isDragOverRoot: false,
      shouldShowProjectTreeLoading: false,
      isProjectFilesPanelVisible: true,
      isProjectExpanded: () => false,
      getConversationRevealPulseKey: () => 0,
      workspaceMessage: (key: string) => key,
    });

    const root = document.createElement('div');
    document.body.append(root);
    const app = createApp({ render: () => h(SidebarContent, state) });
    try {
      app.mount(root);
      await nextTick();
      expect(groupMountCount).toBe(20);

      const initialNodes = [...root.querySelectorAll('.sidebar-project-group')];
      const viewport = root.querySelector<HTMLElement>('[data-sidebar-scroll-viewport="true"]')!;
      viewport.scrollTop = 480;
      viewport.dispatchEvent(new Event('scroll'));

      state.sidebarNav = 'project';
      await nextTick();
      expect(viewport.scrollTop).toBe(0);
      expect(root.querySelector<HTMLElement>('.projects-section')?.style.display).toBe('none');
      expect(initialNodes.every(node => node.isConnected)).toBe(true);

      state.sidebarNav = 'list';
      await nextTick();
      expect(groupMountCount).toBe(20);
      expect(root.querySelector<HTMLElement>('.projects-section')?.style.display).not.toBe('none');
      expect(viewport.scrollTop).toBe(480);
    } finally {
      app.unmount();
      root.remove();
    }
  });
});
