<template>
  <section
    :ref="measureElement"
    class="conversation-visual-row"
    :class="rowClasses"
    :data-index="index"
    :data-visual-turn-start-id="item.isTurnStart ? item.visualTurnId : undefined"
    :data-visual-turn-id="item.visualTurnId"
    :style="rowStyle"
    @mouseenter="$emit('row-mouseenter', item)"
    @mouseleave="$emit('row-mouseleave', item, $event)"
  >
    <div class="conversation-visual-row__content">
      <div class="conversation-visual-row__content-inner">
        <TurnWorkFoldRow
          v-if="item.kind === 'turn-work-fold'"
          :fold="item.fold"
          @toggle="$emit('toggle-work-fold', item.fold.rootMessageId)"
        />
        <ConversationDecisionCards
          v-else-if="item.kind === 'decision-cards'"
          :cards="item.cards"
          :conversation-id="renderScope?.conversationId ?? ''"
        />
        <Message
          v-else
          :message="item.payload"
          :is-streaming="isMessageStreaming"
          @edit-message="$emit('edit-message', $event)"
          @regenerate-response="$emit('regenerate-response', $event)"
        />
      </div>
    </div>

    <div v-if="tailLayout.ownsTailRegion" class="conversation-visual-row__tail">
      <RunScheduledTaskCards
        v-if="runScheduledTasks.cards.value.length > 0"
        :cards="runScheduledTasks.cards.value"
        @act="runScheduledTasks.act"
      />
      <RunCustomAgentCards
        v-if="runCustomAgents.cards.value.length > 0"
        :cards="runCustomAgents.cards.value"
        @act="runCustomAgents.act"
      />
      <div class="conversation-visual-row__tail-line">
        <RunDocumentChangesNote
          v-if="runChangesNote && tailLayout.ownsRunDocumentChanges"
          :note="runChangesNote"
          :expanded="runChanges.expanded.value"
          @toggle="runChanges.setExpanded(!runChanges.expanded.value)"
          @open="runChanges.open"
        />
        <ConversationVisualRowActions
          :answers="actionAnswers"
          :is-streaming="isTurnStreaming"
          variant="turn"
        />
        <RunStatusRow
          v-if="tailLayout.ownsTrailingStatus && trailingStatus"
          class="conversation-visual-row__run-status"
          :status="trailingStatus"
        >
          <template v-if="runStatusAgents.visible.length > 0" #agents>
            <TurnWorkFoldAgents :summary="runStatusAgents" />
          </template>
        </RunStatusRow>
      </div>
      <RunDocumentChangesList
        v-if="runChangesNote && tailLayout.ownsRunDocumentChanges && !runChangesNote.single && runChanges.expanded.value"
        :items="runChangesNote.items"
        :show-all="runChanges.showAll.value"
        :truncated="runChanges.list.value?.truncated ?? false"
        @open="runChanges.open"
        @show-all="runChanges.showAllItems()"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, type CSSProperties } from 'vue';
import type { BaseMessage } from '../../../types';
import type {
  EditUserMessageCommand,
  RegenerateUserMessageCommand,
} from '../../../definitions/userMessageContent';
import { resolveTurnFinalAnswers } from '../../../functions/resolveTerminalFinalAnswer';
import {
  collectVisualTurnRunIds,
  isAnswerSegmentStreaming,
  isVisualTurnOwnedByActiveRun,
} from '../functions/conversationRunRendering';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../definitions/conversationRenderScope';
import {
  projectRunDocumentChangesNote,
  RunDocumentChangesList,
  RunDocumentChangesNote,
  useRunDocumentChanges,
} from '../../../features/run-document-changes';
import { RunScheduledTaskCards, useRunScheduledTasks } from '../../../features/run-scheduled-tasks';
import { RunCustomAgentCards, useRunCustomAgents } from '../../../features/run-custom-agents';
import type { ConversationVisualRow as ConversationVisualRowModel } from '../definitions/conversationVisualRow';
import type {
  ConversationMessageCanvasTrailingStatus,
  ConversationVisualRowMeasureElement,
} from '../definitions/conversationMessageCanvas';
import { resolveConversationRowTailLayout } from '../functions/resolveConversationRowTailLayout';
import { ConversationDecisionCards } from '../../../features/decision-cards';
import { TurnWorkFoldAgents, TurnWorkFoldRow, projectTurnWorkFoldAgents } from '../../../features/turn-work-fold';
import { RunStatusRow } from '../../../shared/execution-presentation';
import Message from '../../Message.vue';
import ConversationVisualRowActions from './ConversationVisualRowActions.vue';

const props = withDefaults(defineProps<{
  item: ConversationVisualRowModel;
  previousRow?: ConversationVisualRowModel;
  turnMessages: readonly BaseMessage[];
  index: number;
  offsetPx?: number;
  measureElement?: ConversationVisualRowMeasureElement;
  activeRunIds?: readonly string[];
  actionsVisible?: boolean;
  isLastRow?: boolean;
  /** 只有主画布最后一行收到；null 表示没有运行。 */
  trailingStatus?: ConversationMessageCanvasTrailingStatus | null;
  /** 只有主时间线列出本轮改动的文档；Subrun 详情不列。 */
  showsRunDocumentChanges?: boolean;
}>(), {
  previousRow: undefined,
  offsetPx: undefined,
  measureElement: undefined,
  activeRunIds: () => [],
  actionsVisible: false,
  isLastRow: false,
  trailingStatus: null,
  showsRunDocumentChanges: false,
});

defineEmits<{
  'row-mouseenter': [row: ConversationVisualRowModel];
  'row-mouseleave': [row: ConversationVisualRowModel, event: globalThis.MouseEvent];
  'edit-message': [command: EditUserMessageCommand];
  'regenerate-response': [command: RegenerateUserMessageCommand];
  'toggle-work-fold': [rootMessageId: string];
}>();

const isTurnStreaming = computed(() => (
  isVisualTurnOwnedByActiveRun(props.turnMessages, props.activeRunIds)
));
const isMessageStreaming = computed(() => (
  props.item.kind === 'message' && isAnswerSegmentStreaming(props.item.payload, isTurnStreaming.value)
));
const actionAnswers = computed(() => resolveTurnFinalAnswers(props.turnMessages));
const runStatusAgents = computed(() => (
  props.trailingStatus
    ? projectTurnWorkFoldAgents(props.turnMessages)
    : { visible: [], totalCount: 0 }
));

const renderScope = inject(CONVERSATION_RENDER_SCOPE_KEY, null);
const turnRunIds = computed(() => collectVisualTurnRunIds(props.turnMessages));
// 运行中由工具卡逐条显示；本轮结束后才读改动清单。
const runChanges = useRunDocumentChanges({
  conversationId: renderScope?.conversationId ?? null,
  rootRunIds: turnRunIds,
  enabled: computed(() => (
    props.showsRunDocumentChanges
    && props.item.isTurnEnd
    && !isTurnStreaming.value
  )),
});
// 同一时机读本轮建了或改了哪些定时任务。
const runScheduledTasks = useRunScheduledTasks({
  conversationId: renderScope?.conversationId ?? null,
  rootRunIds: turnRunIds,
  enabled: computed(() => (
    props.showsRunDocumentChanges
    && props.item.isTurnEnd
    && !isTurnStreaming.value
  )),
});
const runCustomAgents = useRunCustomAgents({
  conversationId: renderScope?.conversationId ?? null,
  rootRunIds: turnRunIds,
  enabled: computed(() => (
    props.showsRunDocumentChanges
    && props.item.isTurnEnd
    && !isTurnStreaming.value
  )),
});
const runChangesNote = computed(() => projectRunDocumentChangesNote(runChanges.list.value?.items ?? []));
const tailLayout = computed(() => resolveConversationRowTailLayout({
  isTurnEnd: props.item.isTurnEnd,
  isLastRow: props.isLastRow,
  hasAnswerActions: actionAnswers.value.length > 0,
  trailingStatusActive: props.trailingStatus !== null,
  hasRunDocumentChanges: runChangesNote.value !== null,
}));
const previousIsUserMessage = computed(() => (
  props.previousRow?.kind === 'message' && props.previousRow.payload.type === 'user_input'
));
const rowClasses = computed(() => ({
  'virtual-conversation-item': props.offsetPx !== undefined,
  'virtual-conversation-canvas-item': props.offsetPx !== undefined,
  'is-turn-start': props.item.isTurnStart,
  'is-turn-end': props.item.isTurnEnd,
  'is-bounded': props.item.bounded,
  'is-actions-visible': props.actionsVisible,
  'follows-user-message': previousIsUserMessage.value,
  // 折叠行与思考行同一种行头，紧贴用户消息的间距规则也相同。
  'follows-user-thought': previousIsUserMessage.value
    && (props.item.kind === 'turn-work-fold'
      || (props.item.kind === 'message' && props.item.payload.type === 'thought')),
  'follows-work-fold': props.previousRow?.kind === 'turn-work-fold',
}));
const rowStyle = computed<CSSProperties | undefined>(() => (
  props.offsetPx === undefined
    ? undefined
    : {
        position: 'absolute',
        top: '0',
        left: '0',
        transform: `translateY(${props.offsetPx}px)`,
      }
));
</script>
