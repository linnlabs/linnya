import { computed, nextTick, ref, shallowRef, type ComponentPublicInstance, type Ref } from 'vue';
import { useVirtualizer } from '@tanstack/vue-virtual';
import type { EditUserMessageCommand, RegenerateUserMessageCommand } from '../../../definitions/userMessageContent';
import type { BaseMessage } from '../../../types';
import { projectConversationVisualRows } from '../../../ui/conversationView/logic/projectConversationVisualRows';
import type { ConversationMessageVisualRow } from '../../../ui/messageCanvas';
import { resolveTurnFinalAnswers } from '../../../functions/resolveTerminalFinalAnswer';
import type {
  VisualRowFixtureGateReport,
  VisualRowFixtureGateResult,
} from '../definitions/visualRowFixture';
import { createConversationVisualRowFixtureMessages } from '../functions/createConversationVisualRowFixtureMessages';
import { waitForVirtualizerSpikeFrame, waitForVirtualizerSpikeFrames } from '../functions/recordVirtualizerSpikeFrames';
import { createVueVirtualizerScrollBridge } from '../../../shared/virtualization/vueVirtualizerScrollBridge';

export function useConversationVisualRowFixture(
  scrollerRef: Ref<HTMLElement | null>,
) {
  const messages = shallowRef<readonly BaseMessage[]>(createConversationVisualRowFixtureMessages());
  const gateReport = ref<VisualRowFixtureGateReport>({ status: 'idle', results: [] });
  // TanStack 会在元素 ref 更新时同步测量。这里不能直接改模板依赖的响应式状态，
  // 否则会形成“测量 -> 重渲染 -> ref 重绑 -> 再测量”的递归更新。
  let measurementCount = 0;
  const measurementSnapshot = ref(0);
  const lastInteraction = ref('none');
  const rows = computed(() => projectConversationVisualRows(messages.value, { widthPx: 680 }));
  const scrollBridge = createVueVirtualizerScrollBridge();

  const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => ({
    count: rows.value.length,
    getScrollElement: () => scrollerRef.value,
    estimateSize: (index: number) => rows.value[index]?.estimatedHeight ?? 80,
    getItemKey: (index: number) => rows.value[index]?.key ?? `visual-row-missing-${index}`,
    anchorTo: 'end',
    followOnAppend: false,
    overscan: 3,
    useAnimationFrameWithResizeObserver: false,
    measureElement: (element, entry) => {
      measurementCount += 1;
      const borderBox = entry?.borderBoxSize?.[0];
      return borderBox?.blockSize ?? element.getBoundingClientRect().height;
    },
    scrollToFn: scrollBridge.scrollToFn,
    onChange: instance => scrollBridge.flushAfterRender(instance),
  })));

  const virtualRows = computed(() => virtualizer.value.getVirtualItems().flatMap((virtualItem) => {
    const row = rows.value[virtualItem.index];
    return row ? [{ row, virtualItem }] : [];
  }));
  const totalSize = computed(() => virtualizer.value.getTotalSize());
  const timelinePositions = computed(() => rows.value.flatMap((row, index) => {
    if (!row.isTurnStart) return [];
    const measurement = virtualizer.value.measurementsCache[index];
    return measurement ? [{ visualTurnId: row.visualTurnId, top: measurement.start }] : [];
  }));

  const measureElement = (element: Element | ComponentPublicInstance | null): void => {
    if (element instanceof HTMLElement) virtualizer.value.measureElement(element);
  };

  const readTurnAnswers = (row: ConversationMessageVisualRow): BaseMessage[] => {
    const sourceIds = new Set(row.turnContext.sourceMessageIds);
    return resolveTurnFinalAnswers(messages.value.filter(message => sourceIds.has(message.id)));
  };

  const copyTurn = async (row: ConversationMessageVisualRow): Promise<void> => {
    await navigator.clipboard.writeText(readTurnAnswers(row).map(answer => answer.content).join('\n\n'));
  };
  const saveTurn = (row: ConversationMessageVisualRow): void => {
    lastInteraction.value = `save: ${row.payload.id}`;
  };
  const recordInteraction = (
    kind: 'edit' | 'regenerate',
    command: EditUserMessageCommand | RegenerateUserMessageCommand,
  ): void => {
    lastInteraction.value = `${kind}: ${command.messageId}`;
  };

  const runGates = async (): Promise<void> => {
    gateReport.value = { status: 'running', results: [] };
    const results: VisualRowFixtureGateResult[] = [];
    await nextTick();
    await waitForVirtualizerSpikeFrames(4);
    virtualizer.value.scrollToEnd();
    await waitForVirtualizerSpikeFrames(4);

    const timeline = timelinePositions.value;
    results.push({
      label: 'timeline anchors',
      passed: timeline.length === 3 && timeline.every((position, index) => (
        index === 0 || position.top > (timeline[index - 1]?.top ?? -1)
      )),
      detail: `${timeline.length} ordered turn starts`,
    });

    const editRow = rows.value.find(row => row.payload.id === 'visual-user-2');
    results.push({
      label: 'edit context',
      passed: editRow?.turnContext.userMessageId === 'visual-user-2'
        && editRow.turnContext.sourceMessageIds.includes('visual-card-answer'),
      detail: editRow ? `${editRow.payload.id} @ ${editRow.visualTurnId}` : 'missing row',
    });

    const scroller = scrollerRef.value;
    const webSearchRowIndex = rows.value.findIndex(
      row => row.payload.id === 'visual-card-web-search',
    );
    if (webSearchRowIndex >= 0) {
      virtualizer.value.scrollToIndex(webSearchRowIndex, { align: 'center' });
      await waitForVirtualizerSpikeFrames(4);
    }
    const webSearchRowElement = scroller?.querySelector<HTMLElement>(
      '[data-visual-row-key="msg_visual-card-web-search"]',
    ) ?? null;
    const webSearchToolCard = webSearchRowElement?.querySelector<HTMLElement>(
      '.tool-calls-message',
    ) ?? null;
    if (webSearchToolCard?.classList.contains('is-collapsed')) {
      webSearchToolCard.querySelector<HTMLElement>('.tool-card__header')?.click();
      await waitForVirtualizerSpikeFrames(4);
    }
    const webSearchContentColumn = webSearchRowElement?.querySelector<HTMLElement>(
      '.visual-row-fixture-row__content-inner',
    ) ?? null;
    const webSearchCard = webSearchRowElement?.querySelector<HTMLElement>('.web-search-card') ?? null;
    const contentColumnRect = webSearchContentColumn?.getBoundingClientRect();
    const webSearchCardRect = webSearchCard?.getBoundingClientRect();
    const containmentTolerancePx = 0.5;
    const isWebSearchContained = !!contentColumnRect
      && !!webSearchCardRect
      && webSearchCardRect.left >= contentColumnRect.left - containmentTolerancePx
      && webSearchCardRect.right <= contentColumnRect.right + containmentTolerancePx
      && (webSearchContentColumn?.scrollWidth ?? 1) <= (webSearchContentColumn?.clientWidth ?? 0);
    results.push({
      label: 'web search column containment',
      passed: isWebSearchContained,
      detail: contentColumnRect && webSearchCardRect
        ? `column ${contentColumnRect.width}px / card ${webSearchCardRect.width}px / scroll ${webSearchContentColumn?.scrollWidth ?? 0}px`
        : 'web search card missing',
    });

    const subagentRowIndex = rows.value.findIndex(row => row.payload.id === 'visual-card-subagent');
    if (subagentRowIndex >= 0) {
      virtualizer.value.scrollToIndex(subagentRowIndex, { align: 'center' });
      await waitForVirtualizerSpikeFrames(4);
    }
    const subagentRow = scroller?.querySelector<HTMLElement>(
      '[data-visual-row-key="msg_visual-card-subagent"]',
    );
    // 正式父卡由工具外壳折叠，展开后直接显示子任务的紧凑进度。
    const subagentHeader = subagentRow?.querySelector<HTMLElement>(
      '.tool-calls-message.is-collapsed .tool-card__header',
    );
    const subagentMeasurementsBefore = measurementCount;
    subagentHeader?.click();
    let visibleTraceRows = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      await waitForVirtualizerSpikeFrame();
      visibleTraceRows = Array.from(subagentRow?.querySelectorAll('.deep-trace__row') ?? [])
        .filter(element => element.getClientRects().length > 0).length;
      if (visibleTraceRows > 0 && measurementCount > subagentMeasurementsBefore) break;
    }
    results.push({
      label: 'subagent lazy expansion',
      passed: !!subagentHeader
        && visibleTraceRows > 0
        && measurementCount > subagentMeasurementsBefore,
      detail: `${subagentHeader ? 'header found' : 'header missing'}, ${visibleTraceRows} visible steps, ${measurementCount - subagentMeasurementsBefore} measurements`,
    });

    measurementSnapshot.value = measurementCount;
    gateReport.value = {
      status: results.every(result => result.passed) ? 'passed' : 'failed',
      results,
    };
  };

  return {
    gateReport,
    lastInteraction,
    measureElement,
    measurementSnapshot,
    messages,
    rows,
    runGates,
    copyTurn,
    saveTurn,
    recordInteraction,
    timelinePositions,
    totalSize,
    virtualRows,
  };
}
