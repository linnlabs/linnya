import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useInboxModalStore } from '../inboxModalStore';
import { useInboxStore } from '../inboxStore';

describe('收件箱 store 项目隔离与弹层状态', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('不同项目的待处理数、未读数与变更序号彼此完全隔离', () => {
    const store = useInboxStore();
    store.applyProjectCounts('p1', { pendingCount: 3, unreadCount: 2 });
    store.applyProjectCounts('p2', { pendingCount: 7, unreadCount: 1 });
    store.noteProjectChanged('p1');

    expect(store.pendingCountOf('p1')).toBe(3);
    expect(store.unreadCountOf('p1')).toBe(2);
    expect(store.changeSeqOf('p1')).toBe(1);

    expect(store.pendingCountOf('p2')).toBe(7);
    expect(store.unreadCountOf('p2')).toBe(1);
    expect(store.changeSeqOf('p2')).toBe(0);
    expect(store.pendingCountOf('p-unknown')).toBe(0);
    expect(store.pendingCountOf(null)).toBe(0);

    store.clearProject('p1');
    expect(store.pendingCountOf('p1')).toBe(0);
    expect(store.pendingCountOf('p2')).toBe(7);
  });

  it('收件箱弹层打开序号随每次显式打开递增，关闭时清空目标项目与来件', () => {
    const modal = useInboxModalStore();
    expect(modal.visible).toBe(false);

    modal.open({ projectId: 'p1', itemId: 'item-1' });
    expect(modal.visible).toBe(true);
    expect(modal.projectId).toBe('p1');
    expect(modal.targetItemId).toBe('item-1');
    expect(modal.openSeq).toBe(1);

    modal.open({ projectId: 'p1', itemId: 'item-2' });
    expect(modal.targetItemId).toBe('item-2');
    expect(modal.openSeq).toBe(2);

    modal.clearTargetItem();
    expect(modal.targetItemId).toBeNull();

    modal.close();
    expect(modal.visible).toBe(false);
    expect(modal.projectId).toBeNull();
    expect(modal.targetItemId).toBeNull();
  });
});
