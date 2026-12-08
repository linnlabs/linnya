// @vitest-environment jsdom

import { effectScope, ref, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectConversationRow } from '@app/schemas';
import { DEFAULT_PROJECT_CONVERSATION_SORT, EMPTY_PROJECT_CONVERSATION_FILTERS } from '../definitions/projectConversations';
import {
  clearProjectConversationFilterConditions,
  clearProjectConversationFilterField,
  countProjectConversationFilterConditions,
  isDefaultProjectConversationSort,
  projectConversationPosition,
} from '../functions/projectConversationNavigation';
import { sortProjectConversationsByAgentLabel } from '../functions/projectConversationRows';
import { useProjectConversationNavigation } from './useProjectConversationNavigation';

const NOW = new Date(2026, 11, 8, 15, 0).getTime();
const HOUR = 60 * 60 * 1000;

function row(id: string, agent: string, hoursAgo: number, pinned = false): ProjectConversationRow {
  return {
    conversation_id: id,
    title: id,
    replied_agent_ids: [agent],
    selected_agent_id: agent,
    turn_count: 1,
    changed_document_count: 0,
    created_at: NOW - 48 * HOUR,
    last_event_at: NOW - hoursAgo * HOUR,
    is_pinned: pinned,
    storage: null,
  };
}

/** Host 查询已按筛选与排序返回的列表；这里再按 Agent 显示名排一次，正是表格里看到的顺序。 */
const hostRows = [row('a', 'writer', 1), row('b', 'analyst', 2), row('c', 'writer', 3), row('d', 'analyst', 4, true)];
const byAgent = sortProjectConversationsByAgentLabel(hostRows, 'asc', item => item.replied_agent_ids[0] ?? '');

let scope: EffectScope;
beforeEach(() => { scope = effectScope(); });
afterEach(() => { scope.stop(); document.body.innerHTML = ''; });

function setup(rows: readonly ProjectConversationRow[], selected: string, active = true) {
  const rowsRef = ref<readonly ProjectConversationRow[]>(rows);
  const selectedId = ref<string | null>(selected);
  const moved: string[] = [];
  const navigation = scope.run(() => useProjectConversationNavigation({
    rows: rowsRef, selectedId, active: ref(active), onMoved: id => moved.push(id),
  }))!;
  return { rowsRef, selectedId, moved, navigation };
}

function press(key: string, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe('对话详情的位置与上一个 / 下一个', () => {
  it('第 n / N 按筛选排序后的顺序算：置顶在前，再按 Agent 名排', () => {
    expect(byAgent.map(item => item.conversation_id)).toEqual(['d', 'b', 'a', 'c']);
    expect(projectConversationPosition(byAgent, 'a')).toEqual({ position: 3, total: 4, previousId: 'b', nextId: 'c' });
    expect(projectConversationPosition(byAgent, 'd')).toMatchObject({ position: 1, previousId: null });
    // 被筛掉的对话不在列表里，没有位置。
    expect(projectConversationPosition(byAgent.filter(item => item.conversation_id !== 'a'), 'a')).toBeNull();
  });

  it('上一个 / 下一个按表格顺序走，到头不再动；换过去后通知界面滚动', () => {
    const ui = setup(byAgent, 'b');
    ui.navigation.next();
    expect(ui.selectedId.value).toBe('a');
    expect(ui.navigation.position.value).toMatchObject({ position: 3, total: 4 });
    ui.navigation.next();
    ui.navigation.next();
    expect(ui.selectedId.value).toBe('c');
    expect(ui.moved).toEqual(['a', 'c']);

    // 换了筛选（列表变短），位置随新列表重算。
    ui.rowsRef.value = byAgent.filter(item => item.conversation_id !== 'a');
    expect(ui.navigation.position.value).toEqual({ position: 3, total: 3, previousId: 'b', nextId: null });
    ui.navigation.previous();
    expect(ui.selectedId.value).toBe('b');
  });
});

describe('K / J 快捷键', () => {
  it('焦点不在输入框时 K 上一个、J 下一个', () => {
    const ui = setup(byAgent, 'b');
    expect(press('j').defaultPrevented).toBe(true);
    expect(ui.selectedId.value).toBe('a');
    press('K');
    expect(ui.selectedId.value).toBe('b');
  });

  it('在搜索框、文本域或可编辑区里打字时不生效', () => {
    const ui = setup(byAgent, 'b');
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    document.body.append(input, textarea, editable);

    for (const target of [input, textarea]) {
      expect(press('j', target).defaultPrevented).toBe(false);
    }
    // jsdom 不实现 isContentEditable，这里补上浏览器里的真实取值。
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    press('k', editable);
    expect(ui.selectedId.value).toBe('b');
  });

  it('对话页没在显示、带修饰键或页面已处理过的按键不响应', () => {
    const hidden = setup(byAgent, 'b', false);
    press('j');
    expect(hidden.selectedId.value).toBe('b');
    scope.stop();
    scope = effectScope();

    const ui = setup(byAgent, 'b');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }));
    const handled = new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(ui.selectedId.value).toBe('b');
  });
});

describe('对话页“筛选”弹层与排序按钮', () => {
  it('条件逐行清除、清除全部保留搜索词；默认排序（最近活动倒序）不点亮', () => {
    const filters = { ...EMPTY_PROJECT_CONVERSATION_FILTERS, query: '采访', agent: 'writer', documents: 'changed' as const };
    expect(countProjectConversationFilterConditions(filters)).toBe(2);
    expect(clearProjectConversationFilterField(filters, 'agent').agent).toBeNull();
    expect(clearProjectConversationFilterConditions(filters)).toEqual({ ...EMPTY_PROJECT_CONVERSATION_FILTERS, query: '采访' });

    expect(isDefaultProjectConversationSort(DEFAULT_PROJECT_CONVERSATION_SORT)).toBe(true);
    expect(isDefaultProjectConversationSort({ key: 'activity', direction: 'asc' })).toBe(false);
    expect(isDefaultProjectConversationSort({ key: 'turns', direction: 'desc' })).toBe(false);
  });
});
