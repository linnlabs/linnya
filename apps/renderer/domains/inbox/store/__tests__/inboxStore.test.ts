import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useInboxSettingsModalStore } from '../inboxSettingsModalStore';
import { useInboxStore } from '../inboxStore';

describe('来件 store 变更序号隔离与设置弹窗状态', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('不同项目的变更序号彼此完全隔离且清理不影响其他项目', () => {
    const store = useInboxStore();
    store.noteProjectChanged('p1');
    store.noteProjectChanged('p1');
    store.noteProjectChanged('p2');

    expect(store.changeSeqOf('p1')).toBe(2);
    expect(store.changeSeqOf('p2')).toBe(1);
    expect(store.changeSeqOf('p-unknown')).toBe(0);
    expect(store.changeSeqOf(null)).toBe(0);

    store.clearProject('p1');
    expect(store.changeSeqOf('p1')).toBe(0);
    expect(store.changeSeqOf('p2')).toBe(1);
  });

  it('项目来件设置弹窗支持指定项目或空项目打开，每次打开递增序号', () => {
    const modal = useInboxSettingsModalStore();
    expect(modal.visible).toBe(false);

    modal.open({ projectId: 'p1' });
    expect(modal.visible).toBe(true);
    expect(modal.projectId).toBe('p1');
    expect(modal.openSeq).toBe(1);

    modal.open({});
    expect(modal.visible).toBe(true);
    expect(modal.projectId).toBeNull();
    expect(modal.openSeq).toBe(2);

    modal.close();
    expect(modal.visible).toBe(false);
    expect(modal.projectId).toBeNull();
  });
});
