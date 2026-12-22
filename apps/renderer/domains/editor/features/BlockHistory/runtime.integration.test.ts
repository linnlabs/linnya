import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockVersion } from '@/shared/ipc/blockHistoryGateway';
import { ensureBlockHistoryLoadedForRootBlockId } from './orchestration/ensureBlockHistoryLoadedForRootBlockId';
import { toggleBlockHistoryForRootBlockId } from './orchestration/toggleBlockHistoryForRootBlockId';
import { useBlockHistory } from './runtime';
const gateway = vi.hoisted(() => ({
  listVersions: vi.fn(),
  createVersion: vi.fn(),
  restoreVersion: vi.fn(),
  deleteVersion: vi.fn(),
}));
vi.mock('@/shared/ipc/blockHistoryGateway', () => ({ createBlockHistoryGateway: () => gateway }));
function version(id: string): BlockVersion {
  return {
    id,
    document_node_id: 'doc',
    target_block_id: 'block',
    block_type: 'baseBlock',
    version_number: 1,
    content_json: '{}',
    origin_type: 'manual',
    origin_metadata: null,
    created_at: 1,
  };
}
describe('块历史共享状态和异步流程', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useBlockHistory().clearBlockHistory('block');
  });
  it('同一文档块并发加载只请求一次，所有消费者共享状态', async () => {
    let resolve: (response: { success: true; data: BlockVersion[] }) => void = () => {};
    gateway.listVersions.mockImplementationOnce(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    const first = useBlockHistory(),
      second = useBlockHistory();
    const a = first.loadBlockHistory('doc', 'block'),
      b = second.loadBlockHistory('doc', 'block');
    expect(first.getUiState('block').isLoading).toBe(true);
    expect(gateway.listVersions).toHaveBeenCalledTimes(1);
    resolve({ success: true, data: [version('v1')] });
    await Promise.all([a, b]);
    expect(first).toBe(second);
    expect(second.getVersions('block').map(v => v.id)).toEqual(['v1']);
    expect(first.getUiState('block').isLoading).toBe(false);
  });
  it('集中挂载的 80 个块分批预取，排队中的同一块合并，失败后仍可从版本入口重试', async () => {
    let active = 0;
    let peak = 0;
    const requests: string[] = [];
    gateway.listVersions.mockImplementation(async ({ targetBlockId }: { targetBlockId: string }) => {
      requests.push(targetBlockId);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      if (targetBlockId === 'row-0') throw new Error('读取中断');
      return { success: true, data: [] };
    });
    const inputs = Array.from({ length: 80 }, (_, i) => ({ documentNodeId: 'doc', blockId: `row-${i}` }));
    const reads = inputs.map(input => ensureBlockHistoryLoadedForRootBlockId(input));
    const duplicate = ensureBlockHistoryLoadedForRootBlockId(inputs[79]);
    const results = await Promise.all([...reads, duplicate]);

    expect(peak).toBeLessThanOrEqual(8);
    expect(requests).toEqual(inputs.map(input => input.blockId));
    expect(results[0]).toMatchObject({ ok: false, reason: 'load-failed' });
    expect(results.slice(1).every(result => result.ok)).toBe(true);
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [{ ...version('first'), target_block_id: 'row-0' }] });
    expect(await toggleBlockHistoryForRootBlockId(inputs[0])).toMatchObject({ action: 'opened', selectedVersionId: 'first' });
    for (const input of inputs) useBlockHistory().clearBlockHistory(input.blockId);
  });
  it.each(['失败回执', '请求异常'])('预加载遇到%s后，再次进入块历史能看到最新版本', async failure => {
    const input = { documentNodeId: 'doc', blockId: 'block' };
    if (failure === '失败回执') {
      gateway.listVersions.mockResolvedValueOnce({ success: false, error: '读取失败' });
    } else {
      gateway.listVersions.mockRejectedValueOnce(new Error('请求中断'));
    }
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [version('v1')] });

    const preload = await ensureBlockHistoryLoadedForRootBlockId(input);
    const opened = await toggleBlockHistoryForRootBlockId(input);

    expect(opened).toEqual({ ok: true, action: 'opened', selectedVersionId: 'v1' });
    expect(preload).toMatchObject({ ok: false, reason: 'load-failed' });
    expect(gateway.listVersions).toHaveBeenCalledTimes(2);
    expect(useBlockHistory().getUiState('block')).toMatchObject({
      mode: 'side-by-side', selectedVersionId: 'v1', isLoading: false,
    });
  });
  it('成功读取到空列表后，再次进入不会重复请求', async () => {
    const input = { documentNodeId: 'doc', blockId: 'block' };
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [] });
    await ensureBlockHistoryLoadedForRootBlockId(input);
    expect(await toggleBlockHistoryForRootBlockId(input)).toEqual({
      ok: true, action: 'skipped', reason: 'no-history-versions',
    });
    expect(gateway.listVersions).toHaveBeenCalledTimes(1);
  });
  it('恢复已提交时，刷新失败仍返回恢复结果并保留上次读取的版本', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [version('v1')] });
    await runtime.loadBlockHistory('doc', 'block');
    gateway.restoreVersion.mockResolvedValueOnce({ success: true, data: version('restored') });
    gateway.listVersions.mockResolvedValueOnce({ success: false, error: '刷新失败' });

    expect((await runtime.restoreVersion('doc', 'block', 'v1'))?.id).toBe('restored');
    expect(runtime.getVersions('block').map(v => v.id)).toEqual(['v1']);
  });
  it('创建前插、删除选中版本优先选择后一邻居，恢复后刷新版本事实', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValue({ success: true, data: [version('v2'), version('v1')] });
    await runtime.loadBlockHistory('doc', 'block');
    runtime.selectVersion('block', 'v2');
    gateway.deleteVersion.mockResolvedValue({ success: true });
    await runtime.deleteVersion('v2');
    expect(runtime.getVersions('block').map(v => v.id)).toEqual(['v1']);
    expect(runtime.getUiState('block').selectedVersionId).toBe('v1');
    gateway.createVersion.mockResolvedValue({ success: true, data: version('v3') });
    await runtime.createVersion({
      documentNodeId: 'doc',
      targetBlockId: 'block',
      blockType: 'baseBlock',
      contentJson: '{}',
      originType: 'manual',
    });
    expect(runtime.getVersions('block').map(v => v.id)).toEqual(['v3', 'v1']);
    runtime.selectVersion('block', 'v1');
    await runtime.deleteVersion('v1');
    expect(runtime.getUiState('block').selectedVersionId).toBe('v3');
    gateway.restoreVersion.mockResolvedValue({ success: true, data: version('restored') });
    gateway.listVersions.mockResolvedValue({
      success: true,
      data: [version('restored'), version('v3')],
    });
    expect((await runtime.restoreVersion('doc', 'block', 'v3'))?.id).toBe('restored');
    expect(runtime.getVersions('block')[0].id).toBe('restored');
  });
  it('删掉最后一个版本后退出历史视图，块回到普通状态', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValue({ success: true, data: [version('only')] });
    await runtime.loadBlockHistory('doc', 'block');
    runtime.setViewMode('block', 'side-by-side');
    runtime.selectVersion('block', 'only');
    expect(runtime.isInHistoryMode('block')).toBe(true);
    gateway.deleteVersion.mockResolvedValue({ success: true });
    await runtime.deleteVersion('only');
    expect(runtime.getVersions('block')).toEqual([]);
    expect(runtime.isInHistoryMode('block')).toBe(false);
    expect(runtime.getUiState('block').selectedVersionId).toBeUndefined();
  });
});
