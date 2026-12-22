import { computed, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockVersion } from '@/shared/ipc/blockHistoryGateway';
import { ensureBlockHistoryLoadedForRootBlockId } from './orchestration/ensureBlockHistoryLoadedForRootBlockId';
import { toggleBlockHistoryForRootBlockId } from './orchestration/toggleBlockHistoryForRootBlockId';
import { useBlockVersionHandleSummary, useHistoryModeRootBlockIds } from './readModel';
import { useBlockHistory } from './runtime';
const gateway = vi.hoisted(() => ({
  listVersions: vi.fn(),
  createVersion: vi.fn(),
  restoreVersion: vi.fn(),
  deleteVersion: vi.fn(),
}));
vi.mock('@/shared/ipc/blockHistoryGateway', () => ({ createBlockHistoryGateway: () => gateway }));
function version(
  id: string,
  documentNodeId = 'doc',
  targetBlockId = 'block',
  versionNumber = 1,
): BlockVersion {
  return {
    id,
    document_node_id: documentNodeId,
    target_block_id: targetBlockId,
    block_type: 'baseBlock',
    version_number: versionNumber,
    content_json: '{}',
    origin_type: 'manual',
    origin_metadata: null,
    created_at: 1,
  };
}
describe('块历史共享状态和异步流程', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const runtime = useBlockHistory();
    for (const documentNodeId of ['doc', 'doc-a', 'doc-b']) {
      runtime.clearDocumentBlockHistory(documentNodeId);
    }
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
    expect(first.getUiState('doc', 'block').isLoading).toBe(true);
    expect(gateway.listVersions).toHaveBeenCalledTimes(1);
    resolve({ success: true, data: [version('v1')] });
    await Promise.all([a, b]);
    expect(first).toBe(second);
    expect(second.getVersions('doc', 'block').map(v => v.id)).toEqual(['v1']);
    expect(first.getUiState('doc', 'block').isLoading).toBe(false);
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
    for (const input of inputs) useBlockHistory().clearBlockHistory('doc', input.blockId);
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
    expect(useBlockHistory().getUiState('doc', 'block')).toMatchObject({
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
    expect(runtime.getVersions('doc', 'block').map(v => v.id)).toEqual(['v1']);
  });
  it('创建前插、删除选中版本优先选择后一邻居，恢复后刷新版本事实', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValue({ success: true, data: [version('v2'), version('v1')] });
    await runtime.loadBlockHistory('doc', 'block');
    runtime.selectVersion('doc', 'block', 'v2');
    gateway.deleteVersion.mockResolvedValue({ success: true });
    await runtime.deleteVersion('v2');
    expect(runtime.getVersions('doc', 'block').map(v => v.id)).toEqual(['v1']);
    expect(runtime.getUiState('doc', 'block').selectedVersionId).toBe('v1');
    gateway.createVersion.mockResolvedValue({ success: true, data: version('v3') });
    await runtime.createVersion({
      documentNodeId: 'doc',
      targetBlockId: 'block',
      blockType: 'baseBlock',
      contentJson: '{}',
      originType: 'manual',
    });
    expect(runtime.getVersions('doc', 'block').map(v => v.id)).toEqual(['v3', 'v1']);
    runtime.selectVersion('doc', 'block', 'v1');
    await runtime.deleteVersion('v1');
    expect(runtime.getUiState('doc', 'block').selectedVersionId).toBe('v3');
    gateway.restoreVersion.mockResolvedValue({ success: true, data: version('restored') });
    gateway.listVersions.mockResolvedValue({
      success: true,
      data: [version('restored'), version('v3')],
    });
    expect((await runtime.restoreVersion('doc', 'block', 'v3'))?.id).toBe('restored');
    expect(runtime.getVersions('doc', 'block')[0].id).toBe('restored');
  });
  it('删掉最后一个版本后退出历史视图，块回到普通状态', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValue({ success: true, data: [version('only')] });
    await runtime.loadBlockHistory('doc', 'block');
    runtime.setViewMode('doc', 'block', 'side-by-side');
    runtime.selectVersion('doc', 'block', 'only');
    expect(runtime.isInHistoryMode('doc', 'block')).toBe(true);
    gateway.deleteVersion.mockResolvedValue({ success: true });
    await runtime.deleteVersion('only');
    expect(runtime.getVersions('doc', 'block')).toEqual([]);
    expect(runtime.isInHistoryMode('doc', 'block')).toBe(false);
    expect(runtime.getUiState('doc', 'block').selectedVersionId).toBeUndefined();
  });
  it('两篇文档共用段落 ID 时，列表、摘要、面板和选中版本互不影响', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockImplementation(async ({ documentNodeId }) => ({
      success: true,
      data: documentNodeId === 'doc-a'
        ? [version('v-a2', 'doc-a', 'block', 2), version('v-a1', 'doc-a', 'block', 1)]
        : [version('v-b1', 'doc-b', 'block', 1)],
    }));
    await runtime.loadBlockHistory('doc-a', 'block');
    await runtime.loadBlockHistory('doc-b', 'block');

    expect(runtime.getVersions('doc-a', 'block').map(v => v.id)).toEqual(['v-a2', 'v-a1']);
    expect(runtime.getVersions('doc-b', 'block').map(v => v.id)).toEqual(['v-b1']);

    const activeDocumentId = ref('doc-a');
    const activeDocument = computed(() => activeDocumentId.value);
    const activeSummary = useBlockVersionHandleSummary(activeDocument, computed(() => 'block'));
    const activeHistoryModeIds = useHistoryModeRootBlockIds(activeDocument);
    expect(activeSummary.value).toEqual({
      hasHistory: true,
      versionCount: 2,
      latestVersionNumber: 2,
    });
    expect(activeHistoryModeIds.value).toEqual([]);

    expect(await toggleBlockHistoryForRootBlockId({
      documentNodeId: 'doc-a',
      blockId: 'block',
    })).toEqual({ ok: true, action: 'opened', selectedVersionId: 'v-a2' });
    expect(runtime.isInHistoryMode('doc-a', 'block')).toBe(true);
    expect(runtime.isInHistoryMode('doc-b', 'block')).toBe(false);
    expect(activeHistoryModeIds.value).toEqual(['block']);

    runtime.selectVersion('doc-a', 'block', 'v-a1');
    activeDocumentId.value = 'doc-b';
    expect(activeSummary.value).toEqual({
      hasHistory: true,
      versionCount: 1,
      latestVersionNumber: 1,
    });
    expect(activeHistoryModeIds.value).toEqual([]);

    expect(await toggleBlockHistoryForRootBlockId({
      documentNodeId: 'doc-b',
      blockId: 'block',
    })).toEqual({ ok: true, action: 'opened', selectedVersionId: 'v-b1' });
    expect(activeHistoryModeIds.value).toEqual(['block']);
    runtime.selectVersion('doc-b', 'block', 'v-b1');
    expect(runtime.getUiState('doc-a', 'block')).toMatchObject({
      mode: 'side-by-side',
      selectedVersionId: 'v-a1',
    });
    expect(runtime.getUiState('doc-b', 'block')).toMatchObject({
      mode: 'side-by-side',
      selectedVersionId: 'v-b1',
    });

    runtime.exitHistoryMode('doc-a', 'block');
    expect(activeHistoryModeIds.value).toEqual(['block']);
    activeDocumentId.value = 'doc-a';
    expect(activeHistoryModeIds.value).toEqual([]);
  });
  it('一篇文档的同名段落已加载为空，不影响另一篇文档的列表和已加载状态', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockImplementation(async ({ documentNodeId }) => ({
      success: true,
      data: documentNodeId === 'doc-a' ? [version('v-a', 'doc-a')] : [],
    }));

    expect(await ensureBlockHistoryLoadedForRootBlockId({
      documentNodeId: 'doc-a',
      blockId: 'block',
    })).toEqual({ ok: true, action: 'loaded' });
    expect(await ensureBlockHistoryLoadedForRootBlockId({
      documentNodeId: 'doc-b',
      blockId: 'block',
    })).toEqual({ ok: true, action: 'loaded' });
    expect(await ensureBlockHistoryLoadedForRootBlockId({
      documentNodeId: 'doc-b',
      blockId: 'block',
    })).toEqual({ ok: true, action: 'already-known' });

    expect(gateway.listVersions).toHaveBeenCalledTimes(2);
    expect(runtime.hasVersions('doc-a', 'block')).toBe(true);
    expect(runtime.hasVersions('doc-b', 'block')).toBe(true);
    expect(runtime.getVersions('doc-a', 'block').map(v => v.id)).toEqual(['v-a']);
    expect(runtime.getVersions('doc-b', 'block')).toEqual([]);
    expect(await toggleBlockHistoryForRootBlockId({
      documentNodeId: 'doc-b',
      blockId: 'block',
    })).toEqual({ ok: true, action: 'skipped', reason: 'no-history-versions' });
  });
  it('切到另一篇文档后才返回的读取结果只写回原文档', async () => {
    const runtime = useBlockHistory();
    let resolveA: (response: { success: true; data: BlockVersion[] }) => void = () => {};
    gateway.listVersions.mockImplementationOnce(
      () => new Promise(done => { resolveA = done; })
    );
    const loadA = runtime.loadBlockHistory('doc-a', 'block');
    expect(runtime.getUiState('doc-a', 'block').isLoading).toBe(true);
    expect(runtime.getUiState('doc-b', 'block').isLoading).toBe(false);

    gateway.listVersions.mockResolvedValueOnce({
      success: true,
      data: [version('v-b', 'doc-b')],
    });
    await runtime.loadBlockHistory('doc-b', 'block');
    expect(runtime.getUiState('doc-a', 'block').isLoading).toBe(true);
    expect(runtime.getUiState('doc-b', 'block').isLoading).toBe(false);
    expect(runtime.getVersions('doc-b', 'block').map(v => v.id)).toEqual(['v-b']);
    expect(runtime.getVersions('doc-a', 'block')).toEqual([]);

    resolveA({ success: true, data: [version('v-a', 'doc-a')] });
    await loadA;
    expect(runtime.getVersions('doc-a', 'block').map(v => v.id)).toEqual(['v-a']);
    expect(runtime.getVersions('doc-b', 'block').map(v => v.id)).toEqual(['v-b']);
  });
  it('文档关闭清理后才返回的读取不会重新写回该文档', async () => {
    const runtime = useBlockHistory();
    let resolveA: (response: { success: true; data: BlockVersion[] }) => void = () => {};
    gateway.listVersions.mockImplementationOnce(
      () => new Promise(done => { resolveA = done; })
    );
    const loadA = runtime.loadBlockHistory('doc-a', 'block');
    runtime.clearDocumentBlockHistory('doc-a');
    resolveA({ success: true, data: [version('v-a', 'doc-a')] });
    await loadA;

    expect(runtime.hasVersions('doc-a', 'block')).toBe(false);
    expect(runtime.getVersions('doc-a', 'block')).toEqual([]);
    expect(runtime.getUiState('doc-a', 'block').isLoading).toBe(false);
  });
  it('排队期间文档已关闭，不再为它发起读取，其他文档照常读到', async () => {
    const releases: Array<() => void> = [];
    gateway.listVersions.mockImplementation(({ documentNodeId }: { documentNodeId: string }) =>
      new Promise(done => {
        releases.push(() => done({ success: true, data: documentNodeId === 'doc-2' ? [version('v-2', 'doc-2')] : [] }));
      })
    );
    const history = useBlockHistory();
    const running = Array.from({ length: 8 }, (_, i) => history.loadBlockHistory('doc', `queued-${i}`));
    const waiting = history.loadBlockHistory('doc', 'queued-late');
    const other = history.loadBlockHistory('doc-2', 'queued-late');
    history.clearDocumentBlockHistory('doc');
    for (const release of releases.splice(0)) release();
    await Promise.all([...running, waiting]);
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    releases[0]();
    await other;

    expect(gateway.listVersions).toHaveBeenCalledTimes(9);
    expect(history.hasVersions('doc', 'queued-late')).toBe(false);
    expect(history.getVersions('doc-2', 'queued-late').map(item => item.id)).toEqual(['v-2']);
  });
  it('记录版本时文档已关闭，重新打开后仍能看到更早的版本', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [version('v1')] });
    await runtime.loadBlockHistory('doc', 'block');
    let finish: (response: { success: true; data: BlockVersion }) => void = () => {};
    gateway.createVersion.mockImplementationOnce(() => new Promise(done => { finish = done; }));
    const creating = runtime.createVersion({
      documentNodeId: 'doc', targetBlockId: 'block', blockType: 'baseBlock', contentJson: '{}', originType: 'manual',
    });
    runtime.clearDocumentBlockHistory('doc');
    finish({ success: true, data: version('v2') });
    expect((await creating)?.id).toBe('v2');

    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [version('v2'), version('v1')] });
    await ensureBlockHistoryLoadedForRootBlockId({ documentNodeId: 'doc', blockId: 'block' });
    expect(runtime.getVersions('doc', 'block').map(v => v.id)).toEqual(['v2', 'v1']);
  });
  it('删除版本期间列表重新读取过，只移除那一个版本', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [version('v2'), version('v1')] });
    await runtime.loadBlockHistory('doc', 'block');
    let finish: (response: { success: true }) => void = () => {};
    gateway.deleteVersion.mockImplementationOnce(() => new Promise(done => { finish = done; }));
    const deleting = runtime.deleteVersion('v1');
    gateway.listVersions.mockResolvedValueOnce({ success: true, data: [version('v3'), version('v2'), version('v1')] });
    await runtime.loadBlockHistory('doc', 'block');
    finish({ success: true });
    await deleting;
    expect(runtime.getVersions('doc', 'block').map(v => v.id)).toEqual(['v3', 'v2']);
  });
  it('恢复和清理一篇文档的块历史不会改动另一篇文档', async () => {
    const runtime = useBlockHistory();
    gateway.listVersions.mockImplementation(async ({ documentNodeId }) => ({
      success: true,
      data: documentNodeId === 'doc-a'
        ? [version('v-a', 'doc-a')]
        : [version('v-b', 'doc-b')],
    }));
    await runtime.loadBlockHistory('doc-a', 'block');
    await runtime.loadBlockHistory('doc-b', 'block');
    runtime.setViewMode('doc-a', 'block', 'side-by-side');
    runtime.setViewMode('doc-b', 'block', 'side-by-side');
    runtime.selectVersion('doc-a', 'block', 'v-a');
    runtime.selectVersion('doc-b', 'block', 'v-b');

    gateway.restoreVersion.mockResolvedValueOnce({
      success: true,
      data: version('restored-b', 'doc-b', 'block', 2),
    });
    gateway.listVersions.mockResolvedValueOnce({
      success: true,
      data: [version('restored-b', 'doc-b', 'block', 2), version('v-b', 'doc-b')],
    });
    expect((await runtime.restoreVersion('doc-b', 'block', 'v-b'))?.id).toBe('restored-b');
    expect(gateway.restoreVersion).toHaveBeenCalledWith({
      documentNodeId: 'doc-b',
      targetBlockId: 'block',
      sourceVersionId: 'v-b',
    });
    expect(runtime.getVersions('doc-b', 'block').map(v => v.id)).toEqual(['restored-b', 'v-b']);
    expect(runtime.getVersions('doc-a', 'block').map(v => v.id)).toEqual(['v-a']);
    expect(runtime.getUiState('doc-a', 'block').selectedVersionId).toBe('v-a');

    runtime.clearDocumentBlockHistory('doc-a');
    expect(runtime.hasVersions('doc-a', 'block')).toBe(false);
    expect(runtime.isInHistoryMode('doc-a', 'block')).toBe(false);
    expect(runtime.getVersions('doc-b', 'block').map(v => v.id)).toEqual(['restored-b', 'v-b']);
    expect(runtime.getUiState('doc-b', 'block')).toMatchObject({
      mode: 'side-by-side',
      selectedVersionId: 'v-b',
    });
  });
});
