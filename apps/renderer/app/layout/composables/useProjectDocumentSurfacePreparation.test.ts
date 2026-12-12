// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, reactive, ref } from 'vue';
import type { DocumentTypeContribution } from '@/app/plugins/types';
import {
  getRendererPerfCollector,
  resetRendererPerfCollectorForTest,
  setPerfObservabilityEnabledOverrideForTest,
} from '@/shared/observability';

const idleCallbacks = vi.hoisted(() => [] as Array<() => void>);

vi.mock('@linnya/renderer-ui', () => ({
  onBrowserIdle: (callback: () => void) => {
    idleCallbacks.push(callback);
    return () => {
      const index = idleCallbacks.indexOf(callback);
      if (index >= 0) idleCallbacks.splice(index, 1);
    };
  },
}));

const treeState = reactive({
  flatProjectTree: [] as Array<{ id: string; type: string }>,
  loadingProjectId: null as string | null,
  loadedProjectId: null as string | null,
});
const navigationState = reactive({
  currentProjectId: null as string | null,
});
const layoutState = reactive({
  activeDocument: null as { projectId: string; id: string; type: string } | null,
});
const enabledTypes = ref<DocumentTypeContribution[]>([]);
const syncPending = ref(false);

vi.mock('@/domains/workspace/tree', () => ({
  useWorkspaceTree: () => treeState,
}));

vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => navigationState,
}));

vi.mock('@/app/plugins/composables', () => ({
  useCreatableDocumentTypes: () => enabledTypes,
  useRendererPluginEntriesSyncPending: () => syncPending,
}));

vi.mock('../store/layoutStore', () => ({
  useLayoutStore: () => ({
    state: layoutState,
  }),
}));

vi.mock('../document/DocumentPane.vue', () => ({ default: {} }));

import {
  beginProjectFileNavigation,
  trackInitialDocumentRegistration,
} from '../orchestration/projectFileNavigationIntent';
import { useProjectDocumentSurfacePreparation } from './useProjectDocumentSurfacePreparation';

function createContribution(options: {
  pluginId: string;
  nodeType: string;
  activeDocumentType: string;
  prepareSurface: (signal: AbortSignal) => Promise<void>;
  setSurfaceRetention?: (retain: boolean) => void;
}): DocumentTypeContribution {
  return {
    pluginId: options.pluginId,
    nodeType: options.nodeType,
    activeDocumentType: options.activeDocumentType,
    createRequestType: options.nodeType,
    createBackend: 'workspace-document',
    surfaceComponent: {},
    prepareSurface: options.prepareSurface,
    setSurfaceRetention: options.setSurfaceRetention,
    label: options.nodeType,
    createLabel: options.nodeType,
    defaultName: options.nodeType,
    iconComponent: {},
    iconClass: 'icon',
    createPriority: 10,
    entityReferences: [],
  };
}

afterEach(() => {
  idleCallbacks.length = 0;
  treeState.flatProjectTree = [];
  treeState.loadingProjectId = null;
  treeState.loadedProjectId = null;
  navigationState.currentProjectId = null;
  layoutState.activeDocument = null;
  enabledTypes.value = [];
  syncPending.value = false;
  setPerfObservabilityEnabledOverrideForTest(null);
  resetRendererPerfCollectorForTest();
});

describe('useProjectDocumentSurfacePreparation', () => {
  it('首轮注册完成时优先准备最后点击的页面，其余可见类型仍按空闲帧串行准备', async () => {
    let finishRegistration!: () => void;
    let finishOpening!: () => void;
    const ready = trackInitialDocumentRegistration(new Promise<void>(resolve => { finishRegistration = resolve; }));
    const opening = new Promise<void>(resolve => { finishOpening = resolve; });
    const prepare = vi.fn(async () => {});
    const selected = vi.fn(() => opening);
    const documentType = createContribution({
      pluginId: 'platform', nodeType: 'document', activeDocumentType: 'editor', prepareSurface: prepare,
    });
    const selectedType = createContribution({
      pluginId: 'drawing', nodeType: 'drawing', activeDocumentType: 'drawing', prepareSurface: selected,
    });
    syncPending.value = true;
    enabledTypes.value = [documentType];
    treeState.flatProjectTree = [{ id: '1', type: 'document' }, { id: '2', type: 'drawing' }];
    const scope = effectScope();
    scope.run(useProjectDocumentSurfacePreparation);
    try {
      beginProjectFileNavigation('document');
      beginProjectFileNavigation('drawing');
      enabledTypes.value = [documentType, selectedType];
      await nextTick();
      expect(idleCallbacks).toHaveLength(0);
      expect(prepare).not.toHaveBeenCalled();
      expect(selected).not.toHaveBeenCalled();

      syncPending.value = false;
      await nextTick();
      expect(selected).toHaveBeenCalledOnce();
      expect(idleCallbacks).toHaveLength(0);
      finishRegistration();
      await ready;
      // 后续同步不应中止在途准备，也不应清空尚未开始的预热队列。
      syncPending.value = true;
      await nextTick();
      finishOpening();
      await vi.waitFor(() => expect(idleCallbacks).toHaveLength(1));
      idleCallbacks.shift()?.();
      expect(prepare).toHaveBeenCalledOnce();
      expect(selected).toHaveBeenCalledOnce();
    } finally {
      scope.stop();
      finishOpening();
      finishRegistration();
      await ready;
    }
  });

  it('保持项目与插件作用域留存，并发上限为 1，并记录打开命中率', async () => {
    setPerfObservabilityEnabledOverrideForTest(true);

    const retentionCalls: Array<{ type: string; retain: boolean }> = [];
    const prepareOrder: string[] = [];
    let releaseCanvas!: () => void;
    const canvasPrepare = vi.fn(
      () => new Promise<void>((resolve) => {
        prepareOrder.push('canvas');
        releaseCanvas = resolve;
      }),
    );
    const slidesPrepare = vi.fn(async () => {
      prepareOrder.push('slides');
    });

    const canvasType = createContribution({
      pluginId: 'canvas',
      nodeType: 'canvas',
      activeDocumentType: 'canvas',
      prepareSurface: canvasPrepare,
      setSurfaceRetention: (retain) => retentionCalls.push({ type: 'canvas', retain }),
    });
    const slidesType = createContribution({
      pluginId: 'slides',
      nodeType: 'slides',
      activeDocumentType: 'slides',
      prepareSurface: slidesPrepare,
      setSurfaceRetention: (retain) => retentionCalls.push({ type: 'slides', retain }),
    });

    enabledTypes.value = [canvasType, slidesType];
    navigationState.currentProjectId = 'project-a';
    treeState.loadedProjectId = 'project-a';
    treeState.flatProjectTree = [
      { id: 'n1', type: 'canvas' },
      { id: 'n2', type: 'slides' },
    ];

    const scope = effectScope();
    scope.run(() => {
      useProjectDocumentSurfacePreparation();
    });
    await nextTick();

    // 当前项目树可见的类型获得留存资格。
    expect(retentionCalls).toEqual([
      { type: 'canvas', retain: true },
      { type: 'slides', retain: true },
    ]);
    // 并发上限 1：仅挂 1 个空闲回调。
    expect(idleCallbacks).toHaveLength(1);
    idleCallbacks.shift()?.();
    await Promise.resolve();
    expect(prepareOrder).toEqual(['canvas']);
    expect(slidesPrepare).not.toHaveBeenCalled();

    // 画布准备完成后才在下一空闲帧启动 slides。
    releaseCanvas();
    await vi.waitFor(() => {
      expect(idleCallbacks).toHaveLength(1);
    });

    // 此时打开 canvas 应命中（hit），打开尚未完成的 slides 应为 in-flight。
    layoutState.activeDocument = { projectId: 'project-a', id: 'n1', type: 'canvas' };
    await nextTick();
    layoutState.activeDocument = { projectId: 'project-a', id: 'n2', type: 'slides' };
    await nextTick();

    const hitSamples = getRendererPerfCollector().getSamples({
      owner: 'surface-prep',
      kind: 'surface-prep-hit-rate',
    });
    expect(hitSamples.map(item => item.details?.outcome)).toEqual(['hit', 'in-flight']);

    // 切到纯文本项目：正在读取期间保留资格，读取完成且不含 canvas 后释放留存。
    retentionCalls.length = 0;
    layoutState.activeDocument = null;
    navigationState.currentProjectId = 'project-b';
    treeState.loadingProjectId = 'project-b';
    treeState.flatProjectTree = [];
    await nextTick();
    expect(retentionCalls).toEqual([]);

    treeState.loadingProjectId = null;
    treeState.loadedProjectId = 'project-b';
    treeState.flatProjectTree = [{ id: 'n3', type: 'document' }];
    await nextTick();
    expect(retentionCalls).toContainEqual({ type: 'canvas', retain: false });

    scope.stop();
  });
});
