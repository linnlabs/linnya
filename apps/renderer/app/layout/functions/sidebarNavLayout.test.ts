import { defineComponent, h } from 'vue';
import { describe, expect, it } from 'vitest';
import type { SidebarNavEntryDescriptor } from '../definitions/sidebarNavLayout';
import {
  DEFAULT_SIDEBAR_NAV_LAYOUT,
  hideSidebarNavEntry,
  isDefaultSidebarNavLayout,
  moveSidebarNavEntry,
  normalizeSidebarNavLayout,
  projectSidebarNavEntries,
  toggleSidebarNavEntry,
} from './sidebarNavLayout';

const DummyIcon = defineComponent({
  name: 'DummyIcon',
  render: () => h('svg'),
});

function makeDescriptors(options: { includeKnowledgeBase?: boolean; scheduledUnread?: number; selectedId?: string } = {}): SidebarNavEntryDescriptor[] {
  const { includeKnowledgeBase = true, scheduledUnread = 0, selectedId } = options;
  const list: SidebarNavEntryDescriptor[] = [{
    id: 'workbench',
    label: '总览',
    icon: DummyIcon,
    selected: false,
    open: () => {},
  }];
  if (includeKnowledgeBase) {
    list.push({
      id: 'knowledge-base',
      label: '知识库',
      icon: DummyIcon,
      selected: selectedId === 'knowledge-base',
      open: () => {},
    });
  }
  list.push(
    {
      id: 'custom-agents',
      label: 'Agent',
      icon: DummyIcon,
      selected: false,
      open: () => {},
    },
    {
      id: 'plugins',
      label: '插件',
      icon: DummyIcon,
      selected: selectedId === 'plugins',
      open: () => {},
    },
    {
      id: 'scheduled-tasks',
      label: '定时任务',
      icon: DummyIcon,
      selected: selectedId === 'scheduled-tasks',
      unread: scheduledUnread,
      open: () => {},
      testId: 'sidebar-scheduled-tasks',
    },
  );
  return list;
}

describe('侧边栏入口布局规则', () => {
  it('隐藏、恢复与换位各自只改目标项，并准确判断是否默认', () => {
    expect(isDefaultSidebarNavLayout(DEFAULT_SIDEBAR_NAV_LAYOUT)).toBe(true);

    const hidden = hideSidebarNavEntry(DEFAULT_SIDEBAR_NAV_LAYOUT, 'plugins');
    expect(hidden.entries.find(item => item.id === 'plugins')?.visible).toBe(false);
    expect(isDefaultSidebarNavLayout(hidden)).toBe(false);

    const restored = toggleSidebarNavEntry(hidden, 'plugins');
    expect(restored.entries.find(item => item.id === 'plugins')?.visible).toBe(true);
    expect(isDefaultSidebarNavLayout(restored)).toBe(true);

    const moved = moveSidebarNavEntry(DEFAULT_SIDEBAR_NAV_LAYOUT, 'scheduled-tasks', 'knowledge-base');
    expect(moved.entries.map(item => item.id)).toEqual(['workbench', 'scheduled-tasks', 'knowledge-base', 'custom-agents', 'plugins']);
    expect(isDefaultSidebarNavLayout(moved)).toBe(false);
  });

  it('坏数据或版本不对时回到默认；认不出的入口或残缺项丢掉', () => {
    for (const broken of [null, undefined, 'invalid', 123, [], { version: 99, entries: [] }, { version: 1, entries: 'bad' }]) {
      expect(normalizeSidebarNavLayout(broken)).toBe(DEFAULT_SIDEBAR_NAV_LAYOUT);
    }

    const normalized = normalizeSidebarNavLayout({
      version: 1,
      entries: [
        null,
        { id: 'unknown-entry', visible: true },
        { id: 'plugins', visible: 'yes' },
        { id: 'scheduled-tasks', visible: false },
        { id: 'scheduled-tasks', visible: true },
      ],
    });
    expect(normalized.entries).toEqual([
      { id: 'workbench', visible: true },
      { id: 'knowledge-base', visible: true },
      { id: 'custom-agents', visible: true },
      { id: 'plugins', visible: true },
      { id: 'scheduled-tasks', visible: false },
    ]);
  });

  it('保存过的旧清单遇到新增入口时插到默认相对位置且默认显示', () => {
    // 模拟旧清单只有定时任务与知识库（且用户已调序并隐藏知识库），新增了排在最前的“总览”和位于知识库之后的“Agent”“插件”
    const insertedMiddle = normalizeSidebarNavLayout({
      version: 1,
      entries: [
        { id: 'scheduled-tasks', visible: true },
        { id: 'knowledge-base', visible: false },
      ],
    });
    expect(insertedMiddle.entries).toEqual([
      { id: 'workbench', visible: true },
      { id: 'scheduled-tasks', visible: true },
      { id: 'knowledge-base', visible: false },
      { id: 'custom-agents', visible: true },
      { id: 'plugins', visible: true },
    ]);

    // 模拟旧清单缺少排在最前的入口，新入口应插在开头并默认显示
    const insertedHead = normalizeSidebarNavLayout({
      version: 1,
      entries: [
        { id: 'plugins', visible: true },
        { id: 'scheduled-tasks', visible: false },
      ],
    });
    expect(insertedHead.entries).toEqual([
      { id: 'workbench', visible: true },
      { id: 'knowledge-base', visible: true },
      { id: 'custom-agents', visible: true },
      { id: 'plugins', visible: true },
      { id: 'scheduled-tasks', visible: false },
    ]);
  });

  it('知识库插件停用时从投影与面板里隐藏，但持久化顺序和显隐保留并在重启用后恢复原处', () => {
    // 把知识库移到插件后面并隐藏
    let layout = moveSidebarNavEntry(DEFAULT_SIDEBAR_NAV_LAYOUT, 'knowledge-base', 'plugins');
    layout = hideSidebarNavEntry(layout, 'knowledge-base');
    expect(layout.entries).toEqual([
      { id: 'workbench', visible: true },
      { id: 'custom-agents', visible: true },
      { id: 'plugins', visible: true },
      { id: 'knowledge-base', visible: false },
      { id: 'scheduled-tasks', visible: true },
    ]);

    // 知识库停用：投影和面板里都不出现知识库
    const whileDisabled = projectSidebarNavEntries(layout, makeDescriptors({ includeKnowledgeBase: false }));
    expect(whileDisabled.shown.map(item => item.id)).toEqual(['workbench', 'custom-agents', 'plugins', 'scheduled-tasks']);
    expect(whileDisabled.hidden).toEqual([]);
    expect(whileDisabled.panelItems.map(item => item.id)).toEqual(['workbench', 'custom-agents', 'plugins', 'scheduled-tasks']);

    // 停用期间操作其他项（例如把定时任务移到最前），知识库的隐藏态与相对位置仍保存在 layout 中
    const afterReorder = moveSidebarNavEntry(layout, 'scheduled-tasks', 'plugins');
    const afterReenabled = projectSidebarNavEntries(
      afterReorder,
      makeDescriptors({ includeKnowledgeBase: true, selectedId: 'knowledge-base' }),
    );
    expect(afterReenabled.shown.map(item => item.id)).toEqual(['workbench', 'custom-agents', 'scheduled-tasks', 'plugins']);
    expect(afterReenabled.hidden.map(item => item.id)).toEqual(['knowledge-base']);
    expect(afterReenabled.hasSelectedHidden).toBe(true);
    expect(afterReenabled.panelItems.map(item => ({ id: item.id, visible: item.visible }))).toEqual([
      { id: 'workbench', visible: true },
      { id: 'custom-agents', visible: true },
      { id: 'scheduled-tasks', visible: true },
      { id: 'plugins', visible: true },
      { id: 'knowledge-base', visible: false },
    ]);
  });

  it('隐藏项的未读数合计到 hiddenUnreadTotal', () => {
    const layout = hideSidebarNavEntry(DEFAULT_SIDEBAR_NAV_LAYOUT, 'scheduled-tasks');
    const projected = projectSidebarNavEntries(layout, makeDescriptors({ scheduledUnread: 5 }));
    expect(projected.hiddenUnreadTotal).toBe(5);
  });
});
