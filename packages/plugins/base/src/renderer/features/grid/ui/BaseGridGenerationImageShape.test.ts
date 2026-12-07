// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGenerationAvailability,
  BaseGenerationProgress,
  BaseGenerationSettings,
  BaseRowWindowSource,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { computeGenerationBatchStats, resolveGenerationCellState } from '../functions/gridGeneration';
import type { ActiveGenerationBatch, ActiveGenerationDialog } from '../orchestration/useGridGeneration';
import BaseGridGenerationBar from './BaseGridGenerationBar.vue';
import BaseGridGenerationCellBadge from './BaseGridGenerationCellBadge.vue';
import BaseGridGenerationDialog from './BaseGridGenerationDialog.vue';

const STUB_SOURCE: BaseRowWindowSource = {
  async readWindow() {
    return { start: 0, rows: [], nextCursor: null };
  },
  async count() {
    return 0;
  },
  async locate() {
    return null;
  },
  subscribe() {
    return () => {};
  },
  async writeCell() {
    return { ok: false, code: 'not_found', message: '' };
  },
};

const BASE_COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c0', label: '章节', type: 'text', width: 160 },
  {
    id: 'c_img_ratio',
    label: '封面图（比例）',
    type: 'image',
    width: 148,
    generation: {
      revision: 1,
      settings: {
        kind: 'image',
        inputColumnIds: ['c0'],
        template: '绘制封面 {{1}}',
        count: 1,
        shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
      },
    },
  },
  {
    id: 'c_img_size',
    label: '封面图（尺寸）',
    type: 'image',
    width: 148,
    generation: {
      revision: 1,
      settings: {
        kind: 'image',
        inputColumnIds: ['c0'],
        template: '绘制海报 {{1}}',
        count: 1,
        shape: { kind: 'size', size: '1024x1536' },
      },
    },
  },
];

function mountDialog(options: {
  readonly dialog: ActiveGenerationDialog;
  readonly availability: BaseGenerationAvailability;
}) {
  const created: Array<{ name: string; settings: BaseGenerationSettings; sampleLimit: number }> = [];
  const saved: Array<{ columnId: string; settings: BaseGenerationSettings }> = [];
  const availabilityRef = ref<BaseGenerationAvailability>(options.availability);
  const dialogRef = ref<ActiveGenerationDialog | null>(options.dialog);

  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => {
      const table: BaseGridTableSource = {
        source: STUB_SOURCE,
        containerId: 'tbl_shape',
        columnIds: BASE_COLUMNS.map(c => c.id),
        generationAvailability: availabilityRef.value,
      };
      return h(BaseGridGenerationDialog, {
        dialog: dialogRef.value,
        table,
        allColumns: BASE_COLUMNS,
        totalRowCount: 10,
        selectedRowIds: [],
        staleCount: 0,
        activeBatch: null,
        onSubmitCreateAndSample: (payload: {
          readonly name: string;
          readonly settings: BaseGenerationSettings;
          readonly sampleLimit: number;
        }) => {
          created.push(payload);
        },
        onSaveSettings: (columnId: string, settings: BaseGenerationSettings) => {
          saved.push({ columnId, settings });
        },
        onClose: () => {
          dialogRef.value = null;
        },
      });
    },
  });
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
  app.mount(host);
  return {
    created,
    saved,
    availabilityRef,
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

describe('Image generation shape control and image_shape_mismatch feedback', () => {
  it('renders pixel size selector (default 1024x1024) for shape=size and validates positive integer WxH', async () => {
    const { created, unmount } = mountDialog({
      dialog: {
        mode: 'create',
        sourceColumn: BASE_COLUMNS[0],
        initialKind: 'image',
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      },
      availability: { image: { shape: 'size' }, imageModelUnavailableReason: null },
    });
    try {
      await nextTick();
      expect(document.body.querySelector('[data-generation-shape-field="size"]')).not.toBeNull();
      expect(document.body.querySelector('[data-generation-shape-mismatch="true"]')).toBeNull();

      // 直接创建：默认提交 { kind: 'size', size: '1024x1024' }，不依赖旧表单 1:1 兜底。
      document.body.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')!.click();
      await nextTick();
      expect(created).toHaveLength(1);
      expect(created[0].settings).toMatchObject({
        kind: 'image',
        shape: { kind: 'size', size: '1024x1024' },
      });

      // 选自定义尺寸并填入非法 0x512 时被拦截，改成正整数 1280x720 后通过。
      const selectTrigger = document.body.querySelector<HTMLButtonElement>(
        '[data-generation-image-size-select="true"] button'
      )!;
      selectTrigger.click();
      await nextTick();
      const options = Array.from(
        document.body.querySelectorAll<HTMLElement>('[role="option"], .custom-select-option')
      );
      expect(options.map(el => el.textContent?.trim())).toEqual([
        '1024x1024',
        '1024x1536',
        '1536x1024',
        '自定义尺寸…',
      ]);
      options[3].click();
      await nextTick();

      const customInput = document.body.querySelector<HTMLInputElement>(
        'input[data-generation-image-size-custom="true"], [data-generation-image-size-custom="true"] input'
      )!;
      customInput.value = '0x512';
      customInput.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(document.body.querySelector('[data-generation-image-size-error="true"]')).not.toBeNull();

      document.body.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')!.click();
      await nextTick();
      expect(created).toHaveLength(1);

      customInput.value = '1280x720';
      customInput.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')!.click();
      await nextTick();
      expect(created).toHaveLength(2);
      expect(created[1].settings).toMatchObject({
        kind: 'image',
        shape: { kind: 'size', size: '1280x720' },
      });
    } finally {
      unmount();
    }
  });

  it('renders aspect_ratio selector (default 1:1) for shape=aspect_ratio and disables create when image=null', async () => {
    const ratioDialog = mountDialog({
      dialog: {
        mode: 'create',
        sourceColumn: BASE_COLUMNS[0],
        initialKind: 'image',
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      },
      availability: { image: { shape: 'aspect_ratio' }, imageModelUnavailableReason: null },
    });
    try {
      await nextTick();
      expect(
        document.body.querySelector('[data-generation-shape-field="aspect_ratio"]')
      ).not.toBeNull();
      document.body.querySelector<HTMLButtonElement>('[data-generation-submit="true"]')!.click();
      await nextTick();
      expect(ratioDialog.created[0].settings).toMatchObject({
        kind: 'image',
        shape: { kind: 'aspect_ratio', aspectRatio: '1:1' },
      });
    } finally {
      ratioDialog.unmount();
    }

    const unavailableDialog = mountDialog({
      dialog: {
        mode: 'create',
        sourceColumn: BASE_COLUMNS[0],
        initialKind: 'image',
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      },
      availability: {
        image: null,
        imageModelUnavailableReason: '当前未配置图片生成模型。',
      },
    });
    try {
      await nextTick();
      expect(
        document.body.querySelector('[data-generation-shape-field="unavailable"]')
      ).not.toBeNull();
      expect(document.body.textContent).toContain('当前未配置图片生成模型。');
      const submitBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-generation-submit="true"]'
      )!;
      expect(submitBtn.disabled).toBe(true);
    } finally {
      unavailableDialog.unmount();
    }
  });

  it('shows mismatch warning in column configure without silently rewriting saved shape until user switches', async () => {
    const { saved, unmount } = mountDialog({
      dialog: {
        mode: 'configure',
        column: BASE_COLUMNS[1], // saved as aspect_ratio 16:9
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      },
      availability: { image: { shape: 'size' }, imageModelUnavailableReason: null },
    });
    try {
      await nextTick();
      const mismatchBanner = document.body.querySelector('[data-generation-shape-mismatch="true"]');
      expect(mismatchBanner).not.toBeNull();
      expect(mismatchBanner?.textContent).toContain('16:9');
      expect(mismatchBanner?.textContent).toContain('像素尺寸');

      // 未点击切换而直接保存时，不静默改写原已保存的比例设置。
      document.body.querySelector<HTMLButtonElement>('[data-generation-save="true"]')!.click();
      await nextTick();
      expect(saved[0].settings).toMatchObject({
        kind: 'image',
        shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
      });

      // 点击“改用像素尺寸（1024x1024）”后切为像素尺寸控件并提交 { kind: 'size', size: '1024x1024' }。
      document.body
        .querySelector<HTMLButtonElement>('[data-generation-shape-switch="true"]')!
        .click();
      await nextTick();
      expect(document.body.querySelector('[data-generation-shape-mismatch="true"]')).toBeNull();
      expect(document.body.querySelector('[data-generation-shape-field="size"]')).not.toBeNull();

      document.body.querySelector<HTMLButtonElement>('[data-generation-save="true"]')!.click();
      await nextTick();
      expect(saved[1].settings).toMatchObject({
        kind: 'image',
        shape: { kind: 'size', size: '1024x1024' },
      });
    } finally {
      unmount();
    }

    // 反向场景：已保存像素尺寸 1024x1536，当前模型要求画面比例 -> 显示不一致提示、不静默改写，点击后切为 1:1。
    const reverse = mountDialog({
      dialog: {
        mode: 'configure',
        column: BASE_COLUMNS[2],
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      },
      availability: { image: { shape: 'aspect_ratio' }, imageModelUnavailableReason: null },
    });
    try {
      await nextTick();
      const mismatch = document.body.querySelector('[data-generation-shape-mismatch="true"]');
      expect(mismatch?.textContent).toContain('1024x1536');
      expect(mismatch?.textContent).toContain('画面比例');
      document.body
        .querySelector<HTMLButtonElement>('[data-generation-shape-switch="true"]')!
        .click();
      await nextTick();
      document.body.querySelector<HTMLButtonElement>('[data-generation-save="true"]')!.click();
      await nextTick();
      expect(reverse.saved[0].settings).toMatchObject({
        kind: 'image',
        shape: { kind: 'aspect_ratio', aspectRatio: '1:1' },
      });
    } finally {
      reverse.unmount();
    }
  });

  it('displays registered image_shape_mismatch copy in both cell badge and progress bar', async () => {
    const expectedText = '图片尺寸形式与当前模型不匹配。请更换尺寸形式或图片模型后重试。';
    const progress: BaseGenerationProgress = {
      state: 'finished',
      inFlightCount: 0,
      items: [{ id: 'r0', state: 'failed', reason: 'image_shape_mismatch' }],
    };
    const stats = computeGenerationBatchStats(progress);
    const cellState = resolveGenerationCellState({
      column: BASE_COLUMNS[1],
      row: { rowId: 'r0', version: 1, cells: { c_img_ratio: null } },
      batchItem: progress.items[0],
    });
    const batch: ActiveGenerationBatch = {
      batchId: 'b_shape',
      columnId: 'c_img_ratio',
      columnLabel: '封面图（比例）',
      kind: 'image',
      isSample: true,
      progress,
      stats,
      itemsByRowId: new Map([['r0', progress.items[0]]]),
      notice: null,
      errorReason: stats.firstFailureReason,
      errorMessage: stats.firstFailureMessage,
      modelMissingKind: null,
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridGenerationBar, { batch }),
          h(BaseGridGenerationCellBadge, {
            state: cellState,
            canRegenerate: true,
            showHoverAction: false,
          }),
        ]),
    });
    app.mount(host);
    try {
      await nextTick();
      expect(host.querySelector('[data-generation-bar-reason="true"]')?.textContent?.trim()).toBe(
        expectedText
      );
      expect(host.querySelector('.base-grid-gen__cell-reason')?.textContent?.trim()).toBe(
        expectedText
      );
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('scrolls clipped shape select field into view before opening dropdown in a scrollable modal body', async () => {
    const { unmount } = mountDialog({
      dialog: {
        mode: 'create',
        sourceColumn: BASE_COLUMNS[0],
        initialKind: 'image',
        busy: false,
        errorReason: null,
        modelMissingKind: null,
      },
      availability: { image: { shape: 'size' }, imageModelUnavailableReason: null },
    });
    try {
      await nextTick();
      const modalContent = document.body.querySelector<HTMLElement>('.modal-content')!;
      const field = document.body.querySelector<HTMLElement>('[data-generation-shape-field="size"]')!;
      const trigger = document.body.querySelector<HTMLButtonElement>(
        '[data-generation-image-size-select="true"] button'
      )!;
      expect(modalContent).not.toBeNull();
      expect(field).not.toBeNull();
      expect(trigger).not.toBeNull();

      modalContent.style.overflowY = 'auto';
      const scrollSpy = vi.fn();
      field.scrollIntoView = scrollSpy;

      // 模拟弹窗正文较矮、控件被滚到可视区下方（被 .modal-content 底部裁切）。
      const rectSpyContainer = vi.spyOn(modalContent, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 500,
        left: 100,
        right: 660,
        width: 560,
        height: 400,
        x: 100,
        y: 100,
        toJSON: () => ({}),
      });
      const rectSpyField = vi.spyOn(field, 'getBoundingClientRect').mockReturnValue({
        top: 540,
        bottom: 596,
        left: 120,
        right: 380,
        width: 260,
        height: 56,
        x: 120,
        y: 540,
        toJSON: () => ({}),
      });

      trigger.click();
      await nextTick();
      expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });

      // 关闭后模拟控件已在可视区内：再次点击不触发多余滚动。
      trigger.click();
      await nextTick();
      scrollSpy.mockClear();
      rectSpyField.mockReturnValue({
        top: 320,
        bottom: 376,
        left: 120,
        right: 380,
        width: 260,
        height: 56,
        x: 120,
        y: 320,
        toJSON: () => ({}),
      });

      trigger.click();
      await nextTick();
      expect(scrollSpy).not.toHaveBeenCalled();

      rectSpyContainer.mockRestore();
      rectSpyField.mockRestore();
    } finally {
      unmount();
    }
  });
});
