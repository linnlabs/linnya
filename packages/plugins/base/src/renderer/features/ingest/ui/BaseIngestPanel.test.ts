// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseColumnMutation,
  BaseColumnOperations,
  BaseIngestBatchReceipt,
  BaseIngestColumnLockView,
  BaseIngestOperations,
  BaseIngestRuleView,
} from '@plugin/base/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia } from 'pinia';
import { createApp, h, nextTick, ref } from 'vue';
import { useBaseIngestPanel } from '../orchestration/useBaseIngestPanel';
import BaseIngestPanel from './BaseIngestPanel.vue';

const { workspaceListeners } = vi.hoisted(() => ({
  workspaceListeners: new Set<(event: { type: string; documentId: string }) => void>(),
}));
vi.mock('@plugin/renderer/workspaceRuntime', () => ({
  subscribeWorkspaceMutations(listener: (event: { type: string; documentId: string }) => void) {
    workspaceListeners.add(listener);
    return () => workspaceListeners.delete(listener);
  },
}));

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.use(createPinia());
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 15));
  await nextTick();
}

function findDialogButton(text: string): HTMLButtonElement | undefined {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('.alert-dialog-footer button')).find(
    button => button.textContent?.trim() === text
  );
}

function createFakeIngestBackend(opts?: { readonly empty?: boolean }) {
  const calls: string[] = [];
  const columnMutations: BaseColumnMutation[] = [];
  let layoutReloads = 0;

  let rules: BaseIngestRuleView[] = opts?.empty
    ? []
    : [
        {
          tableId: 'tbl_inv',
          ruleId: 'rule_wms',
          name: '库存增量同步',
          sourceId: 'src_wms',
          sourceLabel: '仓库同步',
          mode: 'update_only',
          status: 'enabled',
          revision: 2,
          matchFieldId: 'c_sku',
          matchFieldLabel: '商品编号',
          matchReadOnly: true,
          writableFieldIds: ['c_stock'],
          columns: [
            { fieldId: 'c_stock', label: '实时库存', available: true, locked: true, lockActive: true },
          ],
          invalidFieldIds: [],
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000,
        },
        {
          tableId: 'tbl_inv',
          ruleId: 'rule_price',
          name: '价格草稿同步',
          sourceId: 'src_price',
          sourceLabel: '价格中心',
          mode: 'upsert',
          status: 'paused',
          revision: 1,
          matchFieldId: 'c_sku',
          matchFieldLabel: '商品编号',
          matchReadOnly: false,
          writableFieldIds: ['c_sku', 'c_price'],
          columns: [
            { fieldId: 'c_sku', label: '商品编号', available: true, locked: true, lockActive: true },
            { fieldId: 'c_price', label: '售价', available: true, locked: true, lockActive: true },
          ],
          invalidFieldIds: [],
          createdAt: 1_700_000_050_000,
          updatedAt: 1_700_000_200_000,
        },
      ];

  let columnLocks: BaseIngestColumnLockView[] = opts?.empty
    ? []
    : [
        {
          fieldId: 'c_stock',
          label: '实时库存',
          sourceId: 'src_wms',
          sourceLabel: '仓库同步',
          locked: true,
          active: true,
        },
        {
          fieldId: 'c_price',
          label: '售价',
          sourceId: 'src_price',
          sourceLabel: '价格中心',
          locked: true,
          active: true,
        },
      ];

  const batches: BaseIngestBatchReceipt[] = opts?.empty
    ? []
    : [
        {
          tableId: 'tbl_inv',
          batchId: 'batch-wms-1',
          mode: 'update_only',
          status: 'committed',
          noData: false,
          committedAt: Date.now() - 60_000,
          provenance: {
            sourceId: 'src_wms',
            sourceLabel: '仓库同步',
            ruleId: 'rule_wms',
            ruleName: '库存增量同步',
            ruleRevision: 2,
            callerKind: 'external',
            conversationId: null,
            agentRunId: null,
            agentId: null,
            externalSender: { entry: 'wms-cli', name: '仓配脚本' },
          },
          totalRows: 5,
          committed: 5,
          createdCount: 0,
          updatedCount: 5,
          changedCount: 3,
          unchangedCount: 2,
          userOverwritesTotal: 1,
          receipts: [],
        },
        {
          tableId: 'tbl_inv',
          batchId: 'batch-price-empty',
          mode: 'upsert',
          status: 'committed',
          noData: true,
          committedAt: Date.now() - 120_000,
          provenance: {
            sourceId: 'src_price',
            sourceLabel: '价格中心',
            ruleId: 'rule_price',
            ruleName: '价格草稿同步',
            ruleRevision: 1,
            callerKind: 'run',
            conversationId: 'conv_1',
            agentRunId: 'run_1',
            agentId: 'agent_1',
          },
          totalRows: 0,
          committed: 0,
          createdCount: 0,
          updatedCount: 0,
          changedCount: 0,
          unchangedCount: 0,
          receipts: [],
        },
      ];

  const ingest: BaseIngestOperations = {
    async listRules(req) {
      calls.push(`listRules:${req.containerId}`);
      return { ok: true, result: { tableId: req.containerId, rules, columnLocks } };
    },
    async listBatches(req) {
      calls.push(`listBatches:${req.containerId}:${req.sourceId}`);
      const history = batches.filter(batch => batch.provenance.sourceId === req.sourceId);
      return { ok: true, result: { tableId: req.containerId, batches: history } };
    },
    async enableRule(req) {
      calls.push(`enableRule:${req.ruleKey}`);
      const target = rules.find(r => r.ruleId === req.ruleKey);
      if (!target) return { ok: false, code: 'rule_not_found', message: '未找到规则。' };
      const updated: BaseIngestRuleView = { ...target, status: 'enabled' };
      rules = rules.map(r => (r.ruleId === req.ruleKey ? updated : r));
      return { ok: true, result: updated };
    },
    async pauseRule(req) {
      calls.push(`pauseRule:${req.ruleKey}`);
      const target = rules.find(r => r.ruleId === req.ruleKey);
      if (!target) return { ok: false, code: 'rule_not_found', message: '未找到规则。' };
      const updated: BaseIngestRuleView = { ...target, status: 'paused' };
      rules = rules.map(r => (r.ruleId === req.ruleKey ? updated : r));
      return { ok: true, result: updated };
    },
    async pauseSource(req) {
      calls.push(`pauseSource:${req.sourceId}`);
      const pausedRuleIds: string[] = [];
      rules = rules.map(r => {
        if (r.sourceId === req.sourceId && r.status === 'enabled') {
          pausedRuleIds.push(r.ruleId);
          return { ...r, status: 'paused' };
        }
        return r;
      });
      return {
        ok: true,
        result: {
          tableId: req.containerId,
          sourceId: req.sourceId,
          pausedRuleIds,
          rules: rules.filter(r => r.sourceId === req.sourceId),
        },
      };
    },
    async unbindSource(req) {
      calls.push(`unbindSource:${req.sourceId}`);
      const unboundRuleIds: string[] = [];
      rules = rules.map(r => {
        if (r.sourceId === req.sourceId && r.status !== 'unbound') {
          unboundRuleIds.push(r.ruleId);
          return { ...r, status: 'unbound' };
        }
        return r;
      });
      const releasedFieldIds = columnLocks
        .filter(lock => lock.sourceId === req.sourceId)
        .map(lock => lock.fieldId);
      columnLocks = columnLocks.filter(lock => lock.sourceId !== req.sourceId);
      return {
        ok: true,
        result: {
          tableId: req.containerId,
          sourceId: req.sourceId,
          unboundRuleIds,
          releasedFieldIds,
        },
      };
    },
  };

  const columnOperations: BaseColumnOperations = {
    createMany: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
    listTags: async () => [],
    previewType: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
    async apply(req) {
      columnMutations.push(req);
      if (req.kind === 'ingestLock') {
        columnLocks = columnLocks.map(lock =>
          lock.fieldId === req.columnId
            ? { ...lock, locked: req.locked, active: req.locked }
            : lock
        );
        return { ok: true, result: { columnId: req.columnId, revision: 2, changeId: null } };
      }
      return { ok: false, code: 'unsupported', message: 'unsupported' };
    },
  };

  return {
    ingest,
    columnOperations,
    calls,
    columnMutations,
    onLayoutChanged: () => {
      layoutReloads += 1;
    },
    getLayoutReloads: () => layoutReloads,
  };
}

describe('BaseIngestPanel 数据接入面板', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    vi.restoreAllMocks();
  });

  it('面板关闭时对无来源表零请求，打开无来源表展示清晰空态', async () => {
    const backend = createFakeIngestBackend({ empty: true });
    const controller = useBaseIngestPanel({
      containerId: () => 'tbl_empty',
      ingestPort: () => backend.ingest,
      columnOperations: () => backend.columnOperations,
      getLayoutRevision: () => 1,
      getColumnTagId: () => undefined,
      onLayoutChanged: backend.onLayoutChanged,
    });

    // 关闭状态下不发起任何 IPC。
    expect(controller.isOpen.value).toBe(false);
    expect(backend.calls).toEqual([]);

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());
    const app = createApp({
      render: () =>
        controller.isOpen.value ? h(BaseIngestPanel, { controller }) : null,
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());
    await flushUi();

    expect(backend.calls).toEqual([]);
    expect(host.querySelector('[data-base-ingest-panel="true"]')).toBeNull();

    controller.open();
    await flushUi();

    expect(backend.calls).toEqual(['listRules:tbl_empty']);
    expect(host.querySelector('[data-ingest-empty="true"]')?.textContent).toContain(
      '暂无已绑定的数据来源'
    );
  });

  it('按来源读取批次，切表后丢弃上张表的延迟回包和选择', async () => {
    const backend = createFakeIngestBackend({});
    const table = ref('first');
    const controller = useBaseIngestPanel({
      containerId: () => table.value,
      ingestPort: () => backend.ingest,
      columnOperations: () => backend.columnOperations,
      getLayoutRevision: () => 1,
      getColumnTagId: () => undefined,
    });
    controller.open('src_price');
    await flushUi();
    expect(backend.calls).toContain('listBatches:first:src_price');
    let finishRead!: () => void;
    const pending = new Promise<void>(resolve => { finishRead = resolve; });
    const read = backend.ingest.listBatches;
    vi.spyOn(backend.ingest, 'listBatches').mockImplementationOnce(async req => {
      await pending;
      return read(req);
    });
    controller.selectSource('src_wms');
    await flushUi();
    table.value = 'second';
    await nextTick();
    expect(controller.isOpen.value).toBe(false);
    expect(controller.sources.value).toHaveLength(0);
    controller.open('src_price');
    await flushUi();
    finishRead();
    await flushUi();
    expect(backend.calls).toContain('listBatches:second:src_price');
    expect(controller.selectedSource.value?.sourceId).toBe('src_price');
    expect(controller.sources.value.flatMap(source => source.batches)).toHaveLength(1);
  });

  it('打开期间跟随命令行对规则的修改，别的文档更新和关闭后都不再读取', async () => {
    const backend = createFakeIngestBackend();
    const controller = useBaseIngestPanel({
      containerId: () => 'tbl_inv',
      ingestPort: () => backend.ingest,
      columnOperations: () => backend.columnOperations,
      getLayoutRevision: () => 1,
      getColumnTagId: () => undefined,
    });
    const documentUpdated = async (documentId: string) => {
      workspaceListeners.forEach(notify => notify({ type: 'workspace.document.updated', documentId }));
      await flushUi();
    };
    controller.open('src_wms');
    await flushUi();
    expect(controller.selectedSource.value?.status).toBe('enabled');

    await backend.ingest.pauseRule({ containerId: 'tbl_inv', ruleKey: 'rule_wms' });
    await documentUpdated('tbl_other');
    expect(controller.selectedSource.value?.status).toBe('enabled');
    await documentUpdated('tbl_inv');
    expect(controller.selectedSource.value?.status).toBe('paused');

    controller.close();
    backend.calls.length = 0;
    await documentUpdated('tbl_inv');
    expect(backend.calls).toEqual([]);
  });

  it('支持从列菜单直达定位来源，查看真实规则/批次，执行暂停接收、恢复规则、解锁列与确认解绑', async () => {
    const backend = createFakeIngestBackend();
    const controller = useBaseIngestPanel({
      containerId: () => 'tbl_inv',
      ingestPort: () => backend.ingest,
      columnOperations: () => backend.columnOperations,
      getLayoutRevision: () => 1,
      getColumnTagId: () => 'tag_inv',
      onLayoutChanged: backend.onLayoutChanged,
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());
    const app = createApp({
      render: () => (controller.isOpen.value ? h(BaseIngestPanel, { controller }) : null),
    });
    provideTestLocalization(app);
    app.mount(host);
    cleanups.push(() => app.unmount());

    // 从列菜单直达定位 src_price（暂停中的来源）。
    controller.open('src_price');
    await flushUi();
    expect(
      host.querySelector('[data-ingest-selected-source="src_price"]')?.textContent
    ).toContain('价格中心');
    expect(host.querySelector('[data-ingest-batch-id="batch-price-empty"]')?.textContent).toContain(
      '无数据批次'
    );

    // 第一次切换的查询还没完成就点回原来源，最终应展示最后一次点击的批次。
    host.querySelector<HTMLButtonElement>('[data-ingest-source-tab="src_wms"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-ingest-source-tab="src_price"]')?.click();
    await flushUi();
    expect(host.querySelector('[data-ingest-selected-source="src_price"]')).not.toBeNull();
    expect(host.querySelector('[data-ingest-batch-id="batch-price-empty"]')).not.toBeNull();

    // 恢复已暂停规则。
    host.querySelector<HTMLButtonElement>('[data-ingest-rule-enable="rule_price"]')?.click();
    await flushUi();
    expect(backend.calls).toContain('enableRule:rule_price');
    expect(host.querySelector('[data-ingest-source-status="enabled"]')).not.toBeNull();

    // 切换到仓库同步来源，检查真实批次详情（覆盖提示与外部发送方）与作用范围说明。
    host.querySelector<HTMLButtonElement>('[data-ingest-source-tab="src_wms"]')?.click();
    await flushUi();
    const wmsPanelText = host.querySelector('[data-base-ingest-panel="true"]')?.textContent ?? '';
    expect(wmsPanelText).toContain('仅更新');
    expect(wmsPanelText).toContain('商品编号（只读匹配）');
    expect(wmsPanelText).toContain('仓配脚本');
    expect(wmsPanelText).toContain('覆盖手动编辑 1 处');
    expect(wmsPanelText).toContain('不影响其他表或表外调度');

    // 在面板中解锁“实时库存”列需先确认。
    host.querySelector<HTMLElement>('[data-ingest-lock-switch="c_stock"]')?.click();
    await flushUi();
    expect(findDialogButton('解锁此列')).toBeDefined();
    findDialogButton('解锁此列')?.click();
    await flushUi();
    expect(backend.columnMutations).toContainEqual(
      expect.objectContaining({ kind: 'ingestLock', columnId: 'c_stock', locked: false })
    );

    // 暂停来源接收。
    host.querySelector<HTMLButtonElement>('[data-ingest-pause-source="true"]')?.click();
    await flushUi();
    expect(backend.calls).toContain('pauseSource:src_wms');
    expect(host.querySelector('[data-ingest-source-status="paused"]')).not.toBeNull();

    // 解除绑定需确认，取消时不触发，确认后解绑并保留历史批次。
    host.querySelector<HTMLButtonElement>('[data-ingest-unbind-source="true"]')?.click();
    await flushUi();
    expect(document.body.querySelector('.alert-dialog-message')?.textContent).toContain(
      '解绑仅作用于当前表'
    );
    findDialogButton('取消')?.click();
    await flushUi();
    expect(backend.calls).not.toContain('unbindSource:src_wms');

    host.querySelector<HTMLButtonElement>('[data-ingest-unbind-source="true"]')?.click();
    await flushUi();
    findDialogButton('确认解绑')?.click();
    await flushUi();
    expect(backend.calls).toContain('unbindSource:src_wms');
    expect(host.querySelector('[data-ingest-unbound-notice="true"]')).not.toBeNull();
    expect(host.querySelector('[data-ingest-batch-id="batch-wms-1"]')).not.toBeNull();
    expect(backend.getLayoutReloads()).toBeGreaterThanOrEqual(4);
  });
});
