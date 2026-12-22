// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGenerationOperations,
  BaseGenerationProgress,
  BaseGenerationScope,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { appendAssetsToValue, parseAssetsValue } from '../functions/cellValueParsing';
import type { GenerationKind } from '../functions/gridGeneration';
import BaseGrid from './BaseGrid.vue';
import { clickFreshControl } from '../__tests__/clickFreshControl';

function createGenerationGridFixture(options?: {
  readonly totalRows?: number;
  readonly initialProgress?: BaseGenerationProgress;
  readonly staleRows?: readonly { rowId: string; inputsChanged: boolean; settingsChanged: boolean }[];
  readonly imageUnavailableReason?: string;
  readonly applyColumnMutation?: NonNullable<BaseRowWindowSource['columnOperations']>['apply'];
  readonly generationResources?: Pick<
    BaseGridTableSource,
    'generationAvailability' | 'listReferenceImageFields' | 'suggestGenerationColumnName'
  >;
  readonly additionalColumns?: readonly BaseGridColumn[];
}) {
  const totalRows = options?.totalRows ?? 620;
  const createdMutations: unknown[] = [];
  const submitCalls: { columnId: string; scope: BaseGenerationScope }[] = [];
  const retryCalls: { batchId: string; rowIds: readonly string[] }[] = [];
  const resumeCalls: string[] = [];
  const stopCalls: string[] = [];
  const configureCalls: Parameters<BaseGenerationOperations['configure']>[0][] = [];
  let currentProgress: BaseGenerationProgress = options?.initialProgress ?? {
    state: 'running',
    inFlightCount: 1,
    items: [
      { id: 'r0', state: 'completed' },
      { id: 'r1', state: 'running' },
      { id: 'r2', state: 'failed', reason: 'provider_rejected' },
    ],
  };

  const rows: BaseWindowRow[] = [
    {
      rowId: 'r0',
      version: 1,
      cells: { c0: '章节 1', c_ai: '已有摘要' },
      sources: {
        c_ai: {
          kind: 'generation',
          batchId: 'b0',
          settingsRevision: 1,
          inputRevision: 1,
          modelId: 'm1',
        },
      },
    },
    {
      rowId: 'r1',
      version: 1,
      cells: { c0: '章节 2', c_ai: null },
      sources: { c_ai: null },
    },
    {
      rowId: 'r2',
      version: 1,
      cells: { c0: '章节 3', c_ai: null },
      sources: { c_ai: null },
    },
    {
      rowId: 'r3',
      version: 1,
      cells: { c0: '章节 4', c_ai: '人工改过的摘要' },
      sources: { c_ai: { kind: 'user' } },
    },
  ];

  const generation: BaseGenerationOperations = {
    async configure(req) {
      configureCalls.push(req);
      return { revision: 2 };
    },
    async submit(req) {
      submitCalls.push({ columnId: req.columnId, scope: req.scope });
      return { status: 'started', batchId: 'batch_1' };
    },
    async resume(_containerId, batchId) {
      resumeCalls.push(batchId);
      return { status: 'started', batchId };
    },
    async retry(_containerId, batchId, rowIds) {
      retryCalls.push({ batchId, rowIds });
      currentProgress = {
        state: 'finished',
        inFlightCount: 0,
        items: currentProgress.items.map(item =>
          rowIds.includes(item.id) ? { id: item.id, state: 'completed' } : item
        ),
      };
      return { status: 'started', batchId };
    },
    async progress() {
      return currentProgress;
    },
    async stop(_containerId, batchId) {
      stopCalls.push(batchId);
      currentProgress = { ...currentProgress, state: 'stopped' };
    },
    async cancelItem() {},
    async release() {},
    async stale() {
      return {
        rows: options?.staleRows ?? [{ rowId: 'r0', inputsChanged: true, settingsChanged: false }],
        nextOffset: null,
      };
    },
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    generation,
    columnOperations: {
      createMany: async () => ({ ok: false, code: 'unsupported', message: '此数据源不支持批量建列。' }),
      listTags: async () => [{ id: 't1', name: '表' }],
      previewType: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
      async apply(mutation) {
        createdMutations.push(mutation);
        if (options?.applyColumnMutation) return options.applyColumnMutation(mutation);
        return {
          ok: true,
          result: { columnId: 'c_new_ai', revision: 2, changeId: null },
        };
      },
    },
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      const limit = Math.min(req.window.limit, Math.max(0, totalRows - start));
      const slice: BaseWindowRow[] = [];
      for (let i = 0; i < limit; i += 1) {
        const idx = start + i;
        slice.push(
          rows[idx] ?? {
            rowId: `r${idx}`,
            version: 1,
            cells: { c0: `章节 ${idx + 1}`, c_ai: null },
            sources: { c_ai: null },
          }
        );
      }
      return { start, rows: slice, nextCursor: null };
    },
    async count() {
      return totalRows;
    },
    async locate() {
      return 0;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      return {
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
      };
    },
  };

  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '章节', type: 'text', width: 160 },
    {
      id: 'c_ai',
      label: 'AI 摘要',
      type: 'text',
      width: 240,
      generation: {
        revision: 1,
        settings: { kind: 'text', inputColumnIds: ['c0'], template: '总结 {{1}}' },
      },
    },
    ...(options?.additionalColumns ?? []),
  ];

  const table: BaseGridTableSource = {
    source,
    containerId: 'tbl_ai',
    columnIds: columns.map(c => c.id),
    ...options?.generationResources,
    ...(options?.imageUnavailableReason
      ? { generationAvailability: { imageModelUnavailableReason: options.imageUnavailableReason } }
      : {}),
  };

  return {
    table,
    columns,
    createdMutations,
    configureCalls,
    submitCalls,
    retryCalls,
    resumeCalls,
    stopCalls,
    setProgress(next: BaseGenerationProgress) {
      currentProgress = next;
    },
  };
}

function mockViewportGeometry() {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 900,
    bottom: 400,
    width: 900,
    height: 400,
    toJSON: () => ({}),
  });
}

describe('BaseGrid AI column UI', () => {
  it('preserves the entire image generation draft when column creation is rejected', async ({ onTestFinished }) => {
    let rejectSave: (() => void) | undefined;
    const reason = '表格已被修改，请刷新后重新提交。';
    const relation = { id: 'role', label: '关联角色', type: 'relation', width: 160 } satisfies BaseGridColumn;
    const suggest = vi.fn<NonNullable<BaseGridTableSource['suggestGenerationColumnName']>>(
      async () => '生成图片'
    );
    const fixture = createGenerationGridFixture({
      additionalColumns: [relation],
      generationResources: {
        generationAvailability: { image: { shape: 'aspect_ratio' }, imageModelUnavailableReason: null },
        suggestGenerationColumnName: suggest,
        listReferenceImageFields: async () => [
          { id: 'pose', name: '角色定妆照' },
          { id: 'concept', name: '概念图' },
        ],
      },
      async applyColumnMutation() {
        await new Promise<void>(resolve => { rejectSave = resolve; });
        return { ok: false, code: 'version_conflict', message: reason };
      },
    });
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(BaseGrid, { ref: gridRef, table: fixture.table, columns: fixture.columns }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_key: string, fallback: string) => fallback });
    app.mount(host);
    onTestFinished(() => { app.unmount(); host.remove(); });

    function element<T extends HTMLElement = HTMLElement>(selector: string): T {
      const result = document.querySelector<T>(selector);
      if (!result) throw new Error(`未找到控件：${selector}`);
      return result;
    }
    async function select(selector: string, text: string) {
      // 关联表图片列要等异步读取完才渲染下拉，等控件真正出现再点；它可能和这次点击同一毫秒挂上。
      const trigger = await vi.waitFor(() => element(selector));
      await clickFreshControl(trigger);
      // 只在这个触发器打开的菜单里找，不会取到前几次选择后还在退场的旧菜单。
      const option = await vi.waitFor(() => {
        const panel = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
        const found = [...(panel?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])]
          .find(item => item.textContent?.trim() === text);
        if (!found) throw new Error(`未找到选项：${text}`);
        return found;
      });
      option.click();
      await nextTick();
    }
    const nameSelector = 'input[data-generation-name-input="true"]';
    const ratio = '[data-generation-image-ratio-select="true"] button';
    const imageCount = 'button[aria-label="每条记录的图片张数"]';
    const refColumn = 'button[aria-label="参考图列（可选）"]';
    const refField = 'button[aria-label="关联表中的图片列"]';
    const firstBatch = '[data-generation-sample-one="true"] input';

    gridRef.value?.openGenerationCreateDialog(fixture.columns[0], 'image');
    await vi.waitFor(() => expect(element<HTMLInputElement>(nameSelector).value).toBe('生成图片'));
    const name = element<HTMLInputElement>(nameSelector);
    name.value = '分镜预览';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const prompt = element('[data-generation-prompt-input]');
    prompt.append(document.createTextNode(' 绘制夜景分镜'));
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    await select(ratio, '16:9');
    await select(imageCount, '3');
    await select(refColumn, '关联角色');
    await select(refField, '概念图');
    element(firstBatch).click();
    await nextTick();

    const submit = element<HTMLButtonElement>('[data-generation-submit="true"]');
    submit.click();
    await vi.waitFor(() => expect(submit.disabled).toBe(true));
    if (!rejectSave) throw new Error('未发起建列请求');
    rejectSave();
    await vi.waitFor(() => expect(element('.modal-footer [role="alert"]').textContent).toContain(reason));
    expect(element<HTMLInputElement>(nameSelector).value).toBe('分镜预览');
    expect(prompt.textContent).toContain('绘制夜景分镜');
    expect(element(ratio).textContent).toContain('16:9');
    expect(element(imageCount).textContent?.trim()).toBe('3');
    expect(element(refColumn).textContent).toContain('关联角色');
    expect(element(refField).textContent).toContain('概念图');
    expect(element<HTMLInputElement>(firstBatch).checked).toBe(true);
    expect(submit.disabled).toBe(false);
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(fixture.createdMutations).toHaveLength(1);
    expect(fixture.createdMutations[0]).toMatchObject({
      name: '分镜预览',
      generation: {
        inputColumnIds: ['c0'], template: '{{1}} 绘制夜景分镜', count: 3,
        shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
        referenceColumnId: 'role', referenceFieldId: 'concept',
      },
    });
    expect(fixture.submitCalls).toHaveLength(0);
  });

  it('切换生成类型时名称栏不清空，查到新名称后再建列，连点只建一列', async ({ onTestFinished }) => {
    const replies: ((name: string) => void)[] = [];
    const fixture = createGenerationGridFixture({
      generationResources: {
        generationAvailability: { image: { shape: 'aspect_ratio' }, imageModelUnavailableReason: null },
        suggestGenerationColumnName: () => new Promise(resolve => { replies.push(resolve); }),
      },
    });
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(BaseGrid, { ref: gridRef, table: fixture.table, columns: fixture.columns }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_key: string, fallback: string) => fallback });
    app.mount(host);
    onTestFinished(() => { app.unmount(); host.remove(); });

    gridRef.value?.openGenerationCreateDialog(fixture.columns[0], 'image');
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    replies[0]('生成图片');
    const name = document.querySelector<HTMLInputElement>('input[data-generation-name-input="true"]')!;
    const submit = document.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')!;
    await vi.waitFor(() => expect(name.value).toBe('生成图片'));

    const tabs = document.querySelectorAll<HTMLButtonElement>('[data-generation-kind-tabs="true"] button[role="tab"]');
    Array.from(tabs).find(tab => tab.textContent?.trim() === '邮箱')?.click();
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    expect(name.value).toBe('生成图片');
    expect(submit.disabled).toBe(false);
    submit.click();
    submit.click();
    await nextTick();
    expect(fixture.createdMutations).toHaveLength(0);

    replies[1]('邮箱 2');
    await vi.waitFor(() => expect(fixture.createdMutations).toHaveLength(1));
    expect(fixture.createdMutations[0]).toMatchObject({ type: 'email', name: '邮箱 2' });
    await nextTick();
    expect(fixture.createdMutations).toHaveLength(1);
  });

  it('支持从列头菜单建列并默认试跑 5 行或改试 1 行、铺开超 500 行分次说明、且缺图片模型原样显示原因并派发去配置事件', async () => {
    const backendReason = '当前工作区尚未在设置中配置图片生成模型（来自后端原样原因）。';
    const fixture = createGenerationGridFixture({
      totalRows: 620,
      imageUnavailableReason: backendReason,
    });
    const modelSettingsEvents: GenerationKind[] = [];
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: fixture.table,
          columns: fixture.columns,
          prefetchEnabled: false,
          onOpenModelSettings: (kind: GenerationKind) => modelSettingsEvents.push(kind),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      // 1. 打开 c0 列头菜单，展开“根据此列生成”子菜单并进入“图片”验证缺图片模型原因原样呈现 + 去配置事件
      const headerCell = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c0"]')!;
      gridRef.value?.openColumnMenu('c0', headerCell);
      await nextTick();
      const genSubmenu = document.querySelector<HTMLElement>('.base-grid__menu-opt--gen-submenu');
      expect(genSubmenu).not.toBeNull();
      genSubmenu?.click();
      await nextTick();
      const createImageItem = document.querySelector<HTMLElement>(
        '.base-grid__menu-opt--gen-createImage'
      );
      expect(createImageItem).not.toBeNull();
      createImageItem?.click();
      await nextTick();

      const alert = document.querySelector<HTMLElement>('[data-generation-model-unavailable="true"]');
      expect(alert?.textContent).toContain(backendReason);
      document.querySelector<HTMLButtonElement>('[data-generation-configure-model="true"]')?.click();
      expect(modelSettingsEvents).toEqual(['image']);

      // 2. 邮箱沿用文字模型的试跑规则，建列时要保留用户选择的结果类型。
      const tabs = document.querySelectorAll<HTMLButtonElement>(
        '[data-generation-kind-tabs="true"] button[role="tab"]'
      );
      const emailTab = Array.from(tabs).find(tab => tab.textContent?.trim() === '邮箱');
      expect(emailTab).toBeDefined();
      emailTab?.click();
      await nextTick();
      expect(document.querySelector('[data-generation-sample-default="true"]')?.textContent).toContain('5');
      const oneRadio = document.querySelector<HTMLInputElement>(
        '[data-generation-sample-one="true"] input'
      )!;
      oneRadio.click();
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')?.click();

      await vi.waitFor(() => {
        expect(fixture.createdMutations).toHaveLength(1);
        expect(document.querySelector('[data-generation-dialog="createdSample"]')).not.toBeNull();
      });
      expect(fixture.createdMutations[0]).toMatchObject({
        type: 'email',
        name: '章节 · 邮箱',
        generation: { kind: 'text', inputColumnIds: ['c0'] },
      });
      expect(fixture.submitCalls).toHaveLength(0);

      const startSampleBtn = document.querySelector<HTMLButtonElement>(
        '[data-generation-start-sample="true"]'
      )!;
      expect(
        document.querySelector<HTMLInputElement>('[data-generation-sample-one="true"] input')?.checked
      ).toBe(true);
      startSampleBtn.click();

      await vi.waitFor(() => {
        expect(fixture.submitCalls[0]).toEqual({
          columnId: 'c_new_ai',
          scope: { kind: 'sample', limit: 1 },
        });
      });

      // 3. 打开 c_ai 的铺开对话框，选择“当前视图全部”（620 行 > 500 行），确认出现分次确认说明并直接提交
      gridRef.value?.openGenerationRunDialog(fixture.columns[1]);
      await nextTick();
      document
        .querySelector<HTMLInputElement>('[data-generation-scope="all"] input')
        ?.click();
      await nextTick();
      expect(document.querySelector('[data-generation-over-limit="true"]')).not.toBeNull();
      document.querySelector<HTMLButtonElement>('[data-generation-rollout-submit="true"]')?.click();

      await vi.waitFor(() => {
        expect(fixture.submitCalls[1]).toEqual({
          columnId: 'c_ai',
          scope: { kind: 'all' },
        });
      });

      // 4. 列头显示进度且可停止；单格呈现已过期、生成中、失败（可读文案 + 可重试）、人工改写过四态与重新生成
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-header-progress="true"]')?.textContent).toContain(
          '1/3'
        );
        expect(host.querySelector('[data-row-id="r1"] [data-generation-cell-state="running"]')).not.toBeNull();
        expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="failed"]')).not.toBeNull();
        expect(host.querySelector('[data-row-id="r3"] [data-generation-cell-state="manual_override"]')).not.toBeNull();
        expect(host.querySelector('[data-row-id="r0"] [data-generation-cell-state="stale"]')).not.toBeNull();
      });

      // 进行中顶部进度条保持中性底色，失败数段暂不挂警示色；失败原因不裸露 provider_rejected 代码。
      const runningBar = host.querySelector<HTMLElement>('[data-generation-bar="true"]')!;
      expect(runningBar.classList.contains('base-grid-gen__bar--error')).toBe(false);
      expect(runningBar.querySelector('[data-generation-bar-failed-alert="true"]')).toBeNull();
      expect(runningBar.textContent).not.toContain('provider_rejected');
      expect(runningBar.querySelector('[data-generation-bar-reason]')?.textContent?.trim()).toBe(
        '模型服务拒绝了本次请求'
      );

      const failedCellPill = host.querySelector<HTMLElement>(
        '[data-row-id="r2"] [data-generation-cell-state="failed"]'
      )!;
      expect(failedCellPill.textContent).toContain('模型服务拒绝了本次请求');
      expect(failedCellPill.textContent).not.toContain('provider_rejected');
      expect(failedCellPill.getAttribute('title')).toBeNull();
      expect(failedCellPill.getAttribute('data-linnya-tooltip')).toContain('provider_rejected');

      // 停止后（不再运行且仍有失败项）：整条仍中性，只有失败数那一段挂警示色。
      host.querySelector<HTMLButtonElement>('[data-generation-bar-stop="true"]')?.click();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar-failed-alert="true"]')).not.toBeNull();
      });
      expect(
        host.querySelector<HTMLElement>('[data-generation-bar="true"]')?.classList.contains('base-grid-gen__bar--error')
      ).toBe(false);

      // 单格重试失败项
      host
        .querySelector<HTMLButtonElement>('[data-row-id="r2"] [data-generation-cell-retry="true"]')
        ?.click();
      await vi.waitFor(() => {
        expect(fixture.retryCalls).toEqual([{ batchId: 'batch_1', rowIds: ['r2'] }]);
      });

      // 列头停止（重新触发运行中批次后点列头停止）
      fixture.setProgress({
        state: 'running',
        inFlightCount: 1,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'running' },
        ],
      });
      await gridRef.value?.regenerateCell('c_ai', 'r3');
      expect(fixture.submitCalls[fixture.submitCalls.length - 1]).toEqual({
        columnId: 'c_ai',
        scope: { kind: 'regenerateCell', rowId: 'r3' },
      });
      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-header-stop="c_ai"]')).not.toBeNull();
      });
      host.querySelector<HTMLButtonElement>('[data-generation-header-stop="c_ai"]')?.click();
      await vi.waitFor(() => {
        expect(fixture.stopCalls).toEqual(['batch_1', 'batch_1']);
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('提示词输入框插入列名引用块并隐藏 {{1}} 编号，勾选与引用块保持一致，底层仍提交稳定引用', async () => {
    const fixture = createGenerationGridFixture({ totalRows: 10 });
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: fixture.table,
          columns: fixture.columns,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      gridRef.value?.openGenerationCreateDialog(fixture.columns[0], 'text');
      await nextTick();

      const dialog = document.querySelector<HTMLElement>('[data-generation-dialog="create"]')!;
      expect(dialog.textContent).not.toContain('{{1}}');

      // 初始依据列 c0 已自动以列名引用块形式出现在提示词输入框内
      const promptInput = dialog.querySelector<HTMLElement>('[data-generation-prompt-input="true"]')!;
      const initialChips = promptInput.querySelectorAll<HTMLElement>('[data-prompt-ref-col]');
      expect(initialChips).toHaveLength(1);
      expect(initialChips[0].dataset.promptRefCol).toBe('c0');
      expect(initialChips[0].textContent).toContain('章节');

      // 勾选第二依据列 c_ai，提示词同步追加列名引用块
      dialog.querySelector<HTMLElement>('[data-generation-input-col="c_ai"]')?.click();
      await nextTick();
      expect(promptInput.querySelectorAll('[data-prompt-ref-col]')).toHaveLength(2);
      expect(promptInput.querySelector('[data-prompt-ref-col="c_ai"]')?.textContent).toContain(
        'AI 摘要'
      );

      // 删除提示词中 c_ai 的引用块，依据列勾选同步取消
      promptInput.querySelector<HTMLButtonElement>('[data-prompt-ref-remove="c_ai"]')?.click();
      await nextTick();
      expect(promptInput.querySelectorAll('[data-prompt-ref-col]')).toHaveLength(1);
      expect(dialog.querySelector('[data-generation-insert-col="c_ai"]')).toBeNull();

      // 重新点击勾选 c_ai 并提交：底层仍持久化为稳定顺序引用 {{1}} {{2}}
      dialog.querySelector<HTMLElement>('[data-generation-input-col="c_ai"]')?.click();
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')?.click();

      await vi.waitFor(() => {
        expect(fixture.createdMutations).toHaveLength(1);
      });
      expect(fixture.createdMutations[0]).toMatchObject({
        kind: 'create',
        generation: {
          kind: 'text',
          inputColumnIds: ['c0', 'c_ai'],
          template: '{{1}} {{2}}',
        },
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('从图片列新建图片生成时这一列作参考图、依据列为空；依据列候选只列文字类列，旧设置里的复选框依据不再显示为已选', async () => {
    const image = { id: 'c_img', label: '封面', type: 'image', width: 160 } satisfies BaseGridColumn;
    const done = { id: 'c_done', label: '已完成', type: 'checkbox', width: 80 } satisfies BaseGridColumn;
    // 改规则前保存的旧设置：依据列里有复选框。
    const legacy = {
      id: 'c_legacy',
      label: '旧摘要',
      type: 'text',
      width: 200,
      generation: {
        revision: 1,
        settings: { kind: 'text', inputColumnIds: ['c0', 'c_done'], template: '{{1}} 完成：{{2}}' },
      },
    } satisfies BaseGridColumn;
    const fixture = createGenerationGridFixture({
      totalRows: 10,
      additionalColumns: [image, done, legacy],
      generationResources: {
        generationAvailability: { image: { shape: 'aspect_ratio' }, imageModelUnavailableReason: null },
        suggestGenerationColumnName: async () => '封面改图',
      },
    });
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, { ref: gridRef, table: fixture.table, columns: fixture.columns, prefetchEnabled: false }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fallback) => fallback });
    const inputCandidates = () =>
      [...document.querySelectorAll<HTMLElement>('[data-generation-input-col]')].map(
        el => el.dataset.generationInputCol
      );

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      gridRef.value?.openGenerationCreateDialog(image, 'image');
      await vi.waitFor(() =>
        expect(
          document.querySelector<HTMLInputElement>('input[data-generation-name-input="true"]')?.value
        ).toBe('封面改图')
      );
      const dialog = document.querySelector<HTMLElement>('[data-generation-dialog="create"]')!;
      expect(inputCandidates()).toEqual(['c0', 'c_ai', 'c_legacy']);
      expect(dialog.querySelector('[data-generation-insert-col]')).toBeNull();
      const prompt = dialog.querySelector<HTMLElement>('[data-generation-prompt-input]')!;
      expect(prompt.querySelector('[data-prompt-ref-col]')).toBeNull();
      expect(
        dialog.querySelector('button[aria-label="参考图列（可选）"]')?.textContent
      ).toContain('封面');
      prompt.append(document.createTextNode('改成水彩风格'));
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')?.click();
      await vi.waitFor(() => expect(fixture.createdMutations).toHaveLength(1));
      expect(fixture.createdMutations[0]).toMatchObject({
        generation: {
          kind: 'image',
          inputColumnIds: [],
          template: '改成水彩风格',
          referenceColumnId: 'c_img',
        },
      });
      document.querySelector<HTMLButtonElement>('.modal-footer button')?.click();
      await nextTick();

      // 编辑旧设置：复选框既不在候选里，也不出现在已选依据和提示词里；保存后的设置不再含它。
      const header = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c_legacy"]')!;
      gridRef.value?.openColumnMenu('c_legacy', header);
      await nextTick();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--gen-configure')?.click();
      await vi.waitFor(() =>
        expect(document.querySelector('[data-generation-dialog="configure"]')).not.toBeNull()
      );
      expect(inputCandidates()).toEqual(['c0', 'c_ai']);
      expect(
        [...document.querySelectorAll<HTMLElement>('[data-generation-insert-col]')].map(
          el => el.dataset.generationInsertCol
        )
      ).toEqual(['c0']);
      expect(document.querySelector('[data-prompt-ref-col="c_done"]')).toBeNull();
      document.querySelector<HTMLButtonElement>('[data-generation-save="true"]')?.click();
      await vi.waitFor(() => expect(fixture.configureCalls).toHaveLength(1));
      expect(fixture.configureCalls[0].settings).toEqual({
        kind: 'text',
        inputColumnIds: ['c0'],
        template: '{{1}} 完成：',
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('建列成功后弹窗停留在试跑确认步，由用户二次点击直接触发 submit 避免宿主返回 user_interface_required', async () => {
    let awaitingCreateApply = false;
    const fixture = createGenerationGridFixture({ totalRows: 40 });
    const origApply = fixture.table.source.columnOperations!.apply;
    fixture.table.source.columnOperations!.apply = async mutation => {
      awaitingCreateApply = true;
      await Promise.resolve();
      const res = await origApply(mutation);
      // 模拟异步建列完成后当前调用栈已离开用户点击手势
      queueMicrotask(() => {
        awaitingCreateApply = false;
      });
      return res;
    };
    const origSubmit = fixture.table.source.generation!.submit;
    fixture.table.source.generation!.submit = async req => {
      if (awaitingCreateApply) {
        return { status: 'user_interface_required' };
      }
      return origSubmit(req);
    };

    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: fixture.table,
          columns: fixture.columns,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      gridRef.value?.openGenerationCreateDialog(fixture.columns[0], 'text');
      await nextTick();

      // 第一次点击只建列，不自动在异步续延里发 submit。
      document.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')?.click();
      await vi.waitFor(() => {
        expect(fixture.createdMutations).toHaveLength(1);
        expect(document.querySelector('[data-generation-dialog="createdSample"]')).not.toBeNull();
      });
      expect(fixture.submitCalls).toHaveLength(0);

      // 弹窗停在“试跑”步骤，用户可切换试跑行数并由二次点击发起合法试跑。
      document.querySelector<HTMLInputElement>('[data-generation-sample-one="true"] input')?.click();
      await nextTick();
      const startSampleBtn = document.querySelector<HTMLButtonElement>(
        '[data-generation-start-sample="true"]'
      )!;
      expect(
        document.querySelector<HTMLInputElement>('[data-generation-sample-one="true"] input')?.checked
      ).toBe(true);
      startSampleBtn.click();

      await vi.waitFor(() => {
        expect(fixture.submitCalls).toEqual([
          { columnId: 'c_new_ai', scope: { kind: 'sample', limit: 1 } },
        ]);
        expect(document.querySelector('[data-generation-dialog]')).toBeNull();
      });
      // 试跑正常启动后弹窗关闭，且没有 user_interface_required 报错。
      expect(host.querySelector('[data-generation-bar="true"]')?.textContent).not.toContain(
        '当前界面'
      );
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('停止后未生成的 not_started 行在进度条中性显示「已停止，未生成 N 行」与「继续生成剩余 N 行」，格子里不显示失败标记', async () => {
    const notStartedItems = Array.from({ length: 16 }, (_, idx) => ({
      id: `r${idx + 2}`,
      state: 'not_started' as const,
    }));
    const fixture = createGenerationGridFixture({
      totalRows: 20,
      staleRows: [],
      initialProgress: {
        state: 'stopped',
        inFlightCount: 0,
        items: [
          { id: 'r0', state: 'completed' },
          { id: 'r1', state: 'completed' },
          ...notStartedItems,
        ],
      },
    });
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table: fixture.table,
          columns: fixture.columns,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      gridRef.value?.openGenerationRunDialog(fixture.columns[1]);
      await nextTick();
      document.querySelector<HTMLButtonElement>('[data-generation-run-sample="true"]')?.click();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-generation-bar="true"]')).not.toBeNull();
      });

      const bar = host.querySelector<HTMLElement>('[data-generation-bar="true"]')!;
      // 中性显示“已停止，16 条未生成”，绝不写成“16 条失败”，不挂警示色，不出现“重试失败项”。
      expect(bar.getAttribute('role')).toBe('status');
      expect(bar.querySelector('[data-generation-bar-failed-alert="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-failed="true"]')).toBeNull();
      expect(bar.querySelector('[data-generation-bar-cancelled="true"]')?.textContent?.trim()).toBe(
        '已停止，16 条未生成'
      );
      expect(bar.querySelector('[data-generation-bar-retry="true"]')).toBeNull();

      // 未生成行 r2 在格子里不显示红色失败徽标。
      expect(host.querySelector('[data-row-id="r2"] [data-generation-cell-state="failed"]')).toBeNull();

      // 进度条按钮为“继续生成剩余 16 条”，点击直接继续这些剩余行。
      const continueBtn = bar.querySelector<HTMLButtonElement>(
        '[data-generation-bar-continue="true"]'
      )!;
      expect(continueBtn).not.toBeNull();
      expect(continueBtn.textContent).toContain('继续生成剩余 16 条');
      continueBtn.click();

      await vi.waitFor(() => {
        expect(fixture.resumeCalls).toEqual(['batch_1']);
        expect(fixture.retryCalls).toEqual([]);
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('图片 AI 列追加候选图时不覆盖原先选中的封面', () => {
    const initial: JsonValue = {
      kind: 'assets',
      assetIds: ['asset_cover_orig'],
      selectedAssetId: 'asset_cover_orig',
    };
    const next = appendAssetsToValue(parseAssetsValue(initial), ['asset_gen_1', 'asset_gen_2']);
    expect(next).toEqual({
      kind: 'assets',
      assetIds: ['asset_cover_orig', 'asset_gen_1', 'asset_gen_2'],
      selectedAssetId: 'asset_cover_orig',
    });
  });
});
