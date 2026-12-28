import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import * as refId from '../utils/refIdGenerator';
import { useBlockIndexSnapshotStore } from '../stores/blockIndexSnapshotStore';
import { registerBlockRefSnapshot } from './orchestration/registerBlockRefSnapshot';

describe('块引用内存快照', () => {
  beforeEach(() => { setActivePinia(createPinia()); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  it('整批计算成功才覆盖，保留输入副本、跨组件查询和 TTL 清理', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-11T00:00:00Z'));
    const ids = ['block-a', 'block-b'];
    const installing = registerBlockRefSnapshot('document', ids);
    ids.push('later');
    await installing;
    const state = useBlockIndexSnapshotStore();
    const ref = await refId.generateRefId('block-b');
    expect(useBlockIndexSnapshotStore().resolveBlockId('document', ref)).toBe('block-b');
    expect(state.get('document')?.blockIds).toEqual(['block-a', 'block-b']);
    vi.advanceTimersByTime(state.ttlMs + 1);
    expect(state.resolveBlockId('document', ref)).toBeNull(); expect(state.snapshotCount).toBe(0);
  });
  it('仅改显示或文字时复用同一文档的映射并续期，结构变化、跨文档和过期重新构建', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-11T00:00:00Z'));
    const state = useBlockIndexSnapshotStore();
    const compute = vi.spyOn(refId, 'generateRefId');
    await registerBlockRefSnapshot('doc', ['a', 'b']);
    const before = state.get('doc');
    vi.advanceTimersByTime(state.ttlMs - 1);
    await registerBlockRefSnapshot('doc', ['a', 'b']);
    vi.advanceTimersByTime(2);
    expect(state.get('doc')?.refToBlockId).toBe(before?.refToBlockId);
    expect(compute).toHaveBeenCalledTimes(2);

    await registerBlockRefSnapshot('doc', ['b', 'a']);
    expect(state.get('doc')?.blockIds).toEqual(['b', 'a']);
    await registerBlockRefSnapshot('other', ['b', 'a']);
    vi.advanceTimersByTime(state.ttlMs + 1);
    await registerBlockRefSnapshot('doc', ['b', 'a']);
    expect(compute).toHaveBeenCalledTimes(8);
    await registerBlockRefSnapshot('doc', ['b', 'c']);
    expect(state.get('doc')?.blockIds).toEqual(['b', 'c']);
    expect(state.get('doc')?.refToBlockId).toEqual(new Map([
      [refId.normalizeRef(await refId.generateRefId('b')), 'b'],
      [refId.normalizeRef(await refId.generateRefId('c')), 'c'],
    ]));
  });
  it('连续粘贴和撤销时，旧的长列表算完后不能覆盖已恢复的短列表', async () => {
    const state = useBlockIndexSnapshotStore();
    await registerBlockRefSnapshot('doc', ['a']);
    const insert = registerBlockRefSnapshot('doc', ['a', 'b', 'c']);
    const undo = registerBlockRefSnapshot('doc', ['a']);
    await Promise.all([insert, undo]);
    expect(state.get('doc')?.blockIds).toEqual(['a']);
    expect(state.resolveBlockId('doc', await refId.generateRefId('c'))).toBeNull();
  });
  it('失败或已有碰撞规则触发时不提交半份快照', async () => {
    await registerBlockRefSnapshot('document', ['old']);
    const state = useBlockIndexSnapshotStore(); const previous = state.get('document');
    vi.spyOn(refId, 'generateRefId').mockResolvedValue('#abcdef');
    await expect(registerBlockRefSnapshot('document', ['a', 'b'])).rejects.toThrow('ref 碰撞');
    expect(state.get('document')).toBe(previous); expect(state.get('document')?.blockIds).toEqual(['old']);
  });
});
