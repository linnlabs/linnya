<!--
  跨项目总览正式视图：左栏展示项目与昨天以来，点开待办或项目块在左栏原地切换面板，右栏待办保持不动。
-->
<template>
  <main
    ref="scroller"
    class="workbench-view"
    data-testid="workbench-view"
    data-linnya-scrollbar="large"
    @scroll.passive="rememberScroll"
  >
    <div class="workbench-overview">
      <div v-if="loadState === 'error'" class="workbench-view__state" role="alert">
        <p>{{ workbenchMessage('workbench.loadFailed') }}</p>
        <BaseButton variant="secondary" size="md" @click="emit('retry')">
          {{ workbenchMessage('workbench.retry') }}
        </BaseButton>
      </div>

      <SkeletonRows
        v-else-if="!summary"
        class="workbench-view__skeleton"
        :rows="5"
        :label="workbenchMessage('workbench.title')"
      />

      <template v-else>
        <header class="workbench-overview__header">
          <h1 class="workbench-overview__title">{{ workbenchMessage('workbench.title') }}</h1>
          <p v-if="summarySentence" class="workbench-overview__summary" data-testid="workbench-summary-sentence">
            {{ summarySentence }}
          </p>
        </header>

        <div
          v-if="readProblem"
          class="workbench-view__partial"
          role="status"
          data-testid="workbench-partial"
        >
          <span>{{ readProblem }}</span>
          <button type="button" class="workbench-link" @click="emit('retry')">
            {{ workbenchMessage('workbench.retry') }}
          </button>
        </div>

        <div class="workbench-overview__columns">
          <div ref="mainColumn" class="workbench-overview__main">
            <Transition name="workbench-pane-fade" mode="out-in" @after-enter="handlePaneEntered">
              <div
                v-if="activeNeedView"
                key="need-panel"
                class="workbench-overview__panel-host"
              >
                <OverviewNeedPanel
                  :item="activeNeedView.item"
                  :index="activeNeedView.index"
                  :total="needs.length"
                  :handled-elsewhere="activeNeedView.handledElsewhere"
                  @prev="selectPrevNeed"
                  @next="selectNextNeed"
                  @next-available="selectFirstNeed"
                  @close="closePanel(true)"
                  @completed="handleNeedCompleted"
                  @open="target => emit('open', target)"
                >
                  <template v-if="$slots.decision" #decision="slotProps">
                    <slot name="decision" v-bind="slotProps" />
                  </template>
                  <template v-if="$slots.question" #question="slotProps">
                    <slot name="question" v-bind="slotProps" />
                  </template>
                  <template v-if="$slots.approval" #approval="slotProps">
                    <slot name="approval" v-bind="slotProps" />
                  </template>
                  <template v-if="$slots.preview" #preview="slotProps">
                    <slot name="preview" v-bind="slotProps" />
                  </template>
                </OverviewNeedPanel>
              </div>

              <div
                v-else-if="activeProject"
                key="project-panel"
                class="workbench-overview__panel-host"
              >
                <OverviewProjectPanel
                  :project="activeProject"
                  @close="closePanel(true)"
                  @open="target => emit('open', target)"
                  @choose-progress="project => emit('choose-progress', project)"
                  @clear-progress="project => emit('clear-progress', project)"
                >
                  <template v-if="$slots.excerpt" #excerpt="slotProps">
                    <slot name="excerpt" v-bind="slotProps" />
                  </template>
                </OverviewProjectPanel>
              </div>

              <div
                v-else
                key="overview"
                class="workbench-overview__home"
                data-testid="workbench-home"
              >
                <section
                  v-if="isFirstTimeEmpty"
                  class="workbench-first-empty"
                  data-testid="workbench-empty"
                >
                  <p class="workbench-first-empty__text">{{ firstTimeEmptySentence }}</p>
                  <p v-if="projectSplit.quiet.length > 0" class="workbench-quiet-line">
                    <span>{{ quietLinePrefix }}</span>
                    <template v-for="(project, idx) in projectSplit.quiet" :key="project.project_id">
                      <span v-if="idx > 0" aria-hidden="true">{{ workbenchMessage('workbench.listSeparator') }}</span>
                      <button
                        type="button"
                        class="workbench-quiet-link"
                        data-testid="workbench-quiet-project"
                        :data-project-id="project.project_id"
                        :data-project-inspect-id="project.project_id"
                        @click="openProject(project.project_id)"
                      >
                        {{ project.name }}
                      </button>
                    </template>
                  </p>
                </section>

                <template v-else>
                  <section
                    v-if="projectSplit.active.length > 0 || projectSplit.quiet.length > 0"
                    class="workbench-section"
                    aria-labelledby="workbench-projects-heading"
                  >
                    <h2 id="workbench-projects-heading" class="workbench-section__heading">
                      {{ workbenchMessage('workbench.section.projects') }}
                    </h2>

                    <div v-if="projectSplit.active.length > 0" class="workbench-project-grid">
                      <OverviewProjectBlock
                        v-for="entry in projectSplit.active"
                        :key="entry.project.project_id"
                        :entry="entry"
                        @inspect="openProject"
                        @open-project="projectId => emit('open', { kind: 'project', projectId })"
                        @new-conversation="projectId => emit('open', { kind: 'new-conversation', projectId })"
                      />
                    </div>

                    <p v-if="projectSplit.quiet.length > 0" class="workbench-quiet-line">
                      <span>{{ quietLinePrefix }}</span>
                      <template v-for="(project, idx) in projectSplit.quiet" :key="project.project_id">
                        <span v-if="idx > 0" aria-hidden="true">{{ workbenchMessage('workbench.listSeparator') }}</span>
                        <button
                          type="button"
                          class="workbench-quiet-link"
                          data-testid="workbench-quiet-project"
                          :data-project-id="project.project_id"
                          :data-project-inspect-id="project.project_id"
                          @click="openProject(project.project_id)"
                        >
                          {{ project.name }}
                        </button>
                      </template>
                    </p>
                  </section>

                  <section
                    v-if="showSinceYesterday"
                    class="workbench-section workbench-section--outputs"
                    aria-labelledby="workbench-outputs-heading"
                    data-testid="workbench-since-yesterday"
                  >
                    <h2 id="workbench-outputs-heading" class="workbench-section__heading">
                      <span>{{ workbenchMessage('workbench.section.sinceYesterday') }}</span>
                      <span v-if="sinceYesterdaySummary" class="workbench-heading-count">
                        {{ sinceYesterdaySummary }}
                      </span>
                    </h2>

                    <div v-if="sinceYesterday.outputs.length > 0" class="workbench-outputs-grid">
                      <OverviewOutputThumb
                        v-for="output in sinceYesterday.outputs"
                        :key="output.key"
                        :project-id="output.projectId"
                        :project-name="output.projectName"
                        :document-id="output.documentId"
                        :document-type="output.documentType"
                        :title="output.title"
                        :at="output.at"
                        @open="emit('open', output.openTarget)"
                      >
                        <template #preview="slotProps">
                          <slot name="preview" v-bind="slotProps" />
                        </template>
                      </OverviewOutputThumb>
                    </div>
                  </section>
                </template>
              </div>
            </Transition>
          </div>

          <OverviewNeedRail
            :needs="needs"
            :selected-key="selectedNeedKey"
            @select="selectNeed"
          />
        </div>
      </template>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, useTemplateRef, watch } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { WorkbenchProject, WorkbenchSummary } from '@app/schemas/workbench';
import { BaseButton, isModalOverlayOpen, SkeletonRows, useEscapeLayer } from '@linnya/renderer-ui';
import {
  WORKBENCH_STALE_KEY,
  WORKBENCH_UNAVAILABLE_KEY,
  type WorkbenchTarget,
} from '../definitions/workbenchPresentation';
import {
  collectProjectOverview,
  collectSinceYesterday,
  collectSortedNeeds,
  type OverviewNeedItem,
} from '../functions/overviewProjection';
import { areNeedsUncertain, isQuietUncertain } from '../functions/workbenchProjects';
import { refreshWorkbench } from '../orchestration/refreshWorkbench';
import type { WorkbenchLoadState } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewNeedPanel from './OverviewNeedPanel.vue';
import OverviewNeedRail from './OverviewNeedRail.vue';
import OverviewOutputThumb from './OverviewOutputThumb.vue';
import OverviewProjectBlock from './OverviewProjectBlock.vue';
import OverviewProjectPanel from './OverviewProjectPanel.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';
import '../styles/workbench.css';

const props = defineProps<{
  readonly summary: WorkbenchSummary | null;
  readonly loadState: WorkbenchLoadState;
  /** 从别处返回时回到离开前的位置与面板；从侧栏重新进来则从头看。 */
  readonly restoreScroll: boolean;
}>();

const emit = defineEmits<{
  open: [target: WorkbenchTarget];
  retry: [];
  'choose-progress': [project: WorkbenchProject];
  'clear-progress': [project: WorkbenchProject];
}>();

defineSlots<{
  excerpt?: (props: { markdown: string }) => unknown;
  decision?: (props: { card: PendingDecision; onAnswered: () => void }) => unknown;
  question?: (props: { item: OverviewNeedItem; onCompleted: () => void }) => unknown;
  approval?: (props: { item: OverviewNeedItem; onCompleted: () => void }) => unknown;
  preview?: (props: {
    projectId: string;
    documentId: string;
    title: string;
    documentType: string;
  }) => unknown;
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
const presentation = useWorkbenchPresentation();
const view = useWorkbenchViewStore();

// 从侧栏重新进入时在首帧渲染前就重置旧面板，避免离开前打开的面板闪现。
if (!props.restoreScroll) {
  view.rememberScroll(0);
  view.rememberOverviewScroll(null);
  view.closePanel();
}

provide(WORKBENCH_UNAVAILABLE_KEY, computed(() => props.summary?.unavailable ?? []));
provide(WORKBENCH_STALE_KEY, computed(() => props.loadState === 'stale'));

const scroller = useTemplateRef<HTMLElement>('scroller');
const mainColumn = useTemplateRef<HTMLElement>('mainColumn');
const pendingFocusOrigin = ref<
  | { readonly kind: 'need'; readonly key: string }
  | { readonly kind: 'project'; readonly projectId: string }
  | null
>(null);

const needs = computed(() => (
  props.summary ? collectSortedNeeds(props.summary, presentation, workbenchMessage) : []
));
const blockingCount = computed(() => needs.value.filter(item => item.isBlocking).length);
const needsUncertain = computed(() => areNeedsUncertain(
  props.summary?.unavailable ?? [],
  props.loadState === 'stale',
));
const quietUncertain = computed(() => (
  props.loadState === 'stale' || isQuietUncertain(props.summary?.unavailable ?? [])
));

const projectSplit = computed(() => (
  props.summary
    ? collectProjectOverview(props.summary, presentation, workbenchMessage)
    : { active: [], quiet: [], shownFootOutputKeys: new Set<string>() }
));

const sinceYesterday = computed(() => (
  props.summary
    ? collectSinceYesterday(props.summary, projectSplit.value.shownFootOutputKeys, 3)
    : { completedCount: 0, recentOutputCount: 0, outputs: [] }
));

const sinceYesterdaySummary = computed(() => {
  const parts: string[] = [];
  if (sinceYesterday.value.completedCount > 0) {
    parts.push(workbenchMessage('workbench.sinceYesterday.completed', {
      count: sinceYesterday.value.completedCount,
    }));
  }
  if (sinceYesterday.value.recentOutputCount > 0) {
    parts.push(workbenchMessage('workbench.sinceYesterday.outputs', {
      count: sinceYesterday.value.recentOutputCount,
    }));
  }
  return parts.join(' · ');
});

const showSinceYesterday = computed(() => (
  sinceYesterday.value.completedCount > 0
  || sinceYesterday.value.recentOutputCount > 0
  || sinceYesterday.value.outputs.length > 0
));

const isFirstTimeEmpty = computed(() => (
  projectSplit.value.active.length === 0
  && needs.value.length === 0
  && !showSinceYesterday.value
));

const firstTimeEmptySentence = computed(() => {
  if (!props.summary || props.summary.projects.length === 0) {
    return workbenchMessage('workbench.empty.noProject');
  }
  if (quietUncertain.value) {
    return workbenchMessage('workbench.empty.uncertain');
  }
  return workbenchMessage('workbench.empty.noActivity');
});

const quietLinePrefix = computed(() => workbenchMessage(
  quietUncertain.value ? 'workbench.quiet.uncertainLine' : 'workbench.quiet.line',
  { count: projectSplit.value.quiet.length },
));

const summarySentence = computed(() => {
  const total = needs.value.length;
  if (total === 0) {
    if (needsUncertain.value) return workbenchMessage('workbench.summary.uncertain');
    if (isFirstTimeEmpty.value) return '';
    return workbenchMessage('workbench.summary.none');
  }
  if (blockingCount.value > 0) {
    return workbenchMessage('workbench.summary.withBlocking', {
      total,
      blocking: blockingCount.value,
    });
  }
  return workbenchMessage('workbench.summary.withoutBlocking', { total });
});

/** 整次没读到比缺几个来源更要紧，两者都有时只说前者。 */
const readProblem = computed(() => {
  if (!props.summary) return null;
  if (props.loadState === 'stale') {
    return workbenchMessage('workbench.stale', { time: historyTime(props.summary.generated_at) });
  }
  if (props.summary.unavailable.length === 0) return null;
  return workbenchMessage('workbench.partial', {
    sources: props.summary.unavailable
      .map(source => workbenchMessage(`workbench.source.${source}`))
      .join(workbenchMessage('workbench.listSeparator')),
  });
});

const activeNeedView = computed(() => {
  const panel = view.activePanel;
  if (panel?.kind !== 'need') return null;
  const index = needs.value.findIndex(item => item.key === panel.key);
  if (index >= 0) {
    const live = needs.value[index];
    if (live) {
      return { item: live, index, handledElsewhere: false };
    }
  }
  return { item: panel.snapshot, index: -1, handledElsewhere: true };
});

const activeProject = computed(() => {
  const panel = view.activePanel;
  if (panel?.kind !== 'project' || !props.summary) return null;
  return props.summary.projects.find(project => project.project_id === panel.projectId) ?? null;
});

const selectedNeedKey = computed(() => (
  view.activePanel?.kind === 'need' ? view.activePanel.key : null
));

watch(needs, currentNeeds => {
  const panel = view.activePanel;
  if (panel?.kind !== 'need') return;
  const live = currentNeeds.find(item => item.key === panel.key);
  if (live) {
    view.syncNeedSnapshot(live);
  }
});

const panelIdentity = computed(() => {
  const panel = view.activePanel;
  if (!panel) return null;
  return panel.kind === 'need' ? panel.key : panel.projectId;
});
watch(panelIdentity, identity => {
  if (identity !== null) revealPanelStart();
}, { flush: 'post' });

watch(() => props.summary?.projects, projects => {
  const panel = view.activePanel;
  if (panel?.kind !== 'project' || !projects) return;
  if (!projects.some(project => project.project_id === panel.projectId)) {
    view.closePanel();
  }
});

function captureOverviewScrollIfAtHome(): void {
  if (view.activePanel !== null) return;
  view.rememberOverviewScroll(scroller.value?.scrollTop ?? 0);
}

function selectNeed(key: string): void {
  const target = needs.value.find(item => item.key === key);
  if (!target) return;
  captureOverviewScrollIfAtHome();
  view.openNeedPanel(target);
}

function selectFirstNeed(): void {
  const first = needs.value[0];
  if (!first) {
    closePanel(false);
    return;
  }
  view.openNeedPanel(first);
}

function selectPrevNeed(): void {
  const current = activeNeedView.value;
  if (!current || current.index <= 0) return;
  const prev = needs.value[current.index - 1];
  if (prev) view.openNeedPanel(prev);
}

function selectNextNeed(): void {
  const current = activeNeedView.value;
  if (!current || current.index < 0 || current.index >= needs.value.length - 1) return;
  const next = needs.value[current.index + 1];
  if (next) view.openNeedPanel(next);
}

function openProject(projectId: string): void {
  captureOverviewScrollIfAtHome();
  view.openProjectPanel(projectId);
}

/** 页面滚下去之后才打开或切换面板时，左栏开头已在视野之外，滚回来；本来就看得见则不动。 */
function revealPanelStart(): void {
  const host = scroller.value;
  const column = mainColumn.value;
  if (!host || !column) return;
  const offset = column.getBoundingClientRect().top - host.getBoundingClientRect().top;
  if (offset < 0) host.scrollTop += offset;
}

function escapeSelectorValue(value: string): string {
  if (typeof globalThis.CSS?.escape === 'function') {
    return globalThis.CSS.escape(value);
  }
  return value.replace(/["\\]/gu, '\\$&');
}

function restoreFocusForOrigin(
  origin: { readonly kind: 'need'; readonly key: string } | { readonly kind: 'project'; readonly projectId: string },
): boolean {
  const host = scroller.value;
  if (!host) return false;
  const selector = origin.kind === 'need'
    ? `[data-testid="workbench-need"][data-need-key="${escapeSelectorValue(origin.key)}"]`
    : `[data-project-inspect-id="${escapeSelectorValue(origin.projectId)}"]`;
  const candidate = host.querySelector<HTMLElement>(selector);
  if (!candidate) return false;
  candidate.focus();
  return true;
}

async function closePanel(restoreFocus: boolean): Promise<void> {
  const previous = view.activePanel;
  const origin = restoreFocus && previous
    ? (previous.kind === 'need'
      ? { kind: 'need' as const, key: previous.key }
      : { kind: 'project' as const, projectId: previous.projectId })
    : null;
  pendingFocusOrigin.value = origin;
  view.closePanel();
  if (origin) {
    await nextTick();
    if (restoreFocusForOrigin(origin)) {
      pendingFocusOrigin.value = null;
    }
  }
}

async function handlePaneEntered(): Promise<void> {
  if (view.activePanel !== null) return;
  const saved = view.savedOverviewScrollTop;
  if (saved !== null) {
    view.rememberOverviewScroll(null);
    await nextTick();
    if (scroller.value) {
      scroller.value.scrollTop = saved;
    }
  }
  if (pendingFocusOrigin.value) {
    const origin = pendingFocusOrigin.value;
    await nextTick();
    if (restoreFocusForOrigin(origin)) {
      pendingFocusOrigin.value = null;
    }
  }
}

function handleNeedCompleted(key: string): void {
  const currentList = needs.value;
  const currentIndex = currentList.findIndex(item => item.key === key);
  const remaining = currentList.filter(item => item.key !== key);
  if (remaining.length === 0) {
    void closePanel(false);
  } else {
    const nextItem = remaining[Math.min(Math.max(0, currentIndex), remaining.length - 1)];
    if (nextItem) {
      view.openNeedPanel(nextItem);
    } else {
      void closePanel(false);
    }
  }
  void refreshWorkbench();
}

function rememberScroll(): void {
  if (scroller.value) view.rememberScroll(scroller.value.scrollTop);
}

useEscapeLayer({
  active: () => view.activePanel !== null,
  onEscape: () => {
    void closePanel(true);
  },
});

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  if (isEditableTarget(event.target)) return;
  if (isModalOverlayOpen()) return;
  if (view.activePanel?.kind !== 'need') return;
  if (needs.value.length === 0) return;

  event.preventDefault();
  if (event.key === 'ArrowUp') {
    selectPrevNeed();
  } else {
    selectNextNeed();
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeyDown);
  if (!props.restoreScroll) return;
  const top = view.scrollTop;
  await nextTick();
  if (scroller.value) scroller.value.scrollTop = top;
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeyDown);
});
</script>
