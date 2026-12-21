<template>
  <p
    v-if="notice"
    class="slides-compare-notice"
    :role="state.phase === 'failed' ? 'alert' : 'status'"
  >
    {{ notice }}
  </p>
  <div
    v-else-if="description && comparison"
    class="slides-compare"
  >
    <div
      class="slides-compare-list"
      :class="{ 'is-covered': enlarged }"
    >
      <div class="slides-compare-columns">
        <span>{{ description.columns.before }}</span>
        <span>{{ description.columns.after }}</span>
      </div>
      <template
        v-for="row in description.rows"
        :key="row.key"
      >
        <p
          v-if="row.kind === 'note'"
          class="slides-compare-note"
        >
          {{ row.text }}
        </p>
        <section
          v-else
          class="slides-compare-row"
          :aria-label="row.page"
        >
          <p class="slides-compare-label">
            {{ row.page }}<span>{{ row.status }}</span>
          </p>
          <div class="slides-compare-pair">
            <template
              v-for="side in SIDES"
              :key="side"
            >
              <button
                v-if="row[side]"
                type="button"
                class="slides-compare-open"
                :aria-label="message('slides.history.compare.enlarge', { page: row.page, version: description.columns[side] })"
                @click="enlarge(row, side, $event)"
              >
                <SlidesComparedPage
                  :page="row[side]"
                  :slide-size="comparison[side].slideSize"
                  :render="render"
                  :failed-text="message('slides.history.compare.pageFailed')"
                />
              </button>
              <p
                v-else
                class="slides-compare-missing"
              >
                {{ description.missing[side] }}
              </p>
            </template>
          </div>
        </section>
      </template>
    </div>
  </div>
  <section
    v-if="enlarged && enlargedPage && comparison"
    ref="enlargedView"
    class="slides-compare-enlarged"
    tabindex="-1"
    :aria-label="enlarged.row.page"
    @keydown.esc.stop.prevent="closeEnlarged"
  >
    <div class="slides-history-bar">
      <BaseButton
        variant="plain"
        @click="closeEnlarged"
      >
        <template #icon>
          <ChevronIcon direction="left" />
        </template>
        {{ message('slides.history.compare.back') }}
      </BaseButton>
      <SegmentedTabs
        v-if="sideTabs.length > 1"
        :model-value="enlarged.side"
        :tabs="sideTabs"
        :aria-label="message('slides.history.compare.side')"
        @update:model-value="selectSide"
      />
    </div>
    <p class="slides-compare-label">
      {{ enlarged.row.page }}<span>{{ enlarged.row.status }}</span>
    </p>
    <div class="slides-compare-stage">
      <SlidesComparedPage
        :key="enlarged.side"
        :page="enlargedPage"
        :slide-size="comparison[enlarged.side].slideSize"
        :render="render"
        :failed-text="message('slides.history.compare.pageFailed')"
      />
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue';
import { useHistoryTime, useLocalization } from '@app/localization';
import { BaseButton, SegmentedTabs } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { resolveSlidesBackendFailureMessageByKey } from '../../../shared/backendFailureMessages';
import { renderSlideRasterToImageBitmap } from '../../slideRasterization';
import type { SlidesHistoryMessage } from '../definitions/historyMessages';
import {
  describeVersionComparison,
  type ComparedPageRow,
  type VersionComparisonSide,
} from '../functions/describeVersionComparison';
import { presentationHistoryIpc } from '../infrastructure/presentationHistoryIpc';
import { createSerialPageRenderer } from '../orchestration/createSerialPageRenderer';
import { useVersionComparison, type VersionComparisonState } from '../orchestration/useVersionComparison';
import SlidesComparedPage from './SlidesComparedPage.vue';

const SIDES = ['before', 'after'] as const satisfies readonly VersionComparisonSide[];

const props = defineProps<{ documentId: string; versionId: string; message: SlidesHistoryMessage }>();
/** 放大一页时盖住上方的查看方式，由外层把它设为不可操作。 */
const emit = defineEmits<{ enlarge: [value: boolean] }>();

const { message: translate } = useLocalization();
const { historyDateTime } = useHistoryTime();
const state = useVersionComparison(() => presentationHistoryIpc.compare({
  documentId: props.documentId, versionId: props.versionId,
}));
const render = createSerialPageRenderer(renderSlideRasterToImageBitmap);

const comparison = computed(() => state.value.phase === 'ready' ? state.value.comparison : null);
const description = computed(() => comparison.value
  ? describeVersionComparison(comparison.value, props.message, historyDateTime)
  : null);
const notice = computed(() => describeNotice(state.value));
function describeNotice(current: VersionComparisonState): string | null {
  switch (current.phase) {
    case 'loading': return props.message('slides.history.compare.loading');
    case 'single': return props.message('slides.history.compare.single');
    case 'failed': return current.failureMessage
      ? resolveSlidesBackendFailureMessageByKey(current.failureMessage.key, translate, current.failureMessage.params)
      : props.message('slides.history.compare.failed');
    case 'ready': return current.comparison.pages.every(row => row.kind === 'same')
      ? props.message('slides.history.compare.unchanged')
      : null;
  }
}

const enlarged = shallowRef<{ readonly row: ComparedPageRow; readonly side: VersionComparisonSide } | null>(null);
const enlargedPage = computed(() => enlarged.value?.row[enlarged.value.side] ?? null);
const enlargedView = ref<HTMLElement | null>(null);
let opener: HTMLElement | null = null;
const sideTabs = computed(() => SIDES
  .filter(side => enlarged.value?.row[side])
  .map(side => ({ id: side, label: description.value?.columns[side] ?? '' })));

async function enlarge(row: ComparedPageRow, side: VersionComparisonSide, event: MouseEvent): Promise<void> {
  opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  enlarged.value = { row, side };
  emit('enlarge', true);
  await nextTick();
  enlargedView.value?.focus({ preventScroll: true });
}

function selectSide(value: string): void {
  const side = SIDES.find(candidate => candidate === value);
  if (enlarged.value && side) enlarged.value = { row: enlarged.value.row, side };
}

async function closeEnlarged(): Promise<void> {
  enlarged.value = null;
  emit('enlarge', false);
  await nextTick();
  opener?.focus({ preventScroll: true });
}
</script>
