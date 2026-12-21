<template>
  <div class="slides-history">
    <div
      class="slides-history-bar"
      :inert="enlarged"
    >
      <SegmentedTabs
        :model-value="view"
        :tabs="viewTabs"
        :aria-label="message('slides.history.views')"
        @update:model-value="selectView"
      />
    </div>
    <PresentationReadonlyPreview
      v-if="view === 'preview'"
      :read="readPreview"
      :labels="labels"
      autofocus
    />
    <SlidesVersionComparison
      v-else
      :document-id="documentId"
      :version-id="versionId"
      :message="message"
      @enlarge="enlarged = $event"
    />
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLocalization } from '@app/localization';
import { SegmentedTabs } from '@linnya/renderer-ui';
import { PresentationReadonlyPreview } from '../../presentationPreview';
import { SLIDES_HISTORY_FALLBACKS, type SlidesHistoryMessage } from '../definitions/historyMessages';
import { presentationHistoryIpc } from '../infrastructure/presentationHistoryIpc';
import { useSlidesHistoryViewStore } from '../store/slidesHistoryViewStore';
import SlidesVersionComparison from './SlidesVersionComparison.vue';

const props = defineProps<{ documentId: string; versionId: string }>();
const localization = useLocalization();
const store = useSlidesHistoryViewStore();
const view = computed(() => store.viewOf(props.documentId));
const enlarged = ref(false);
const message: SlidesHistoryMessage = (key, params) =>
  localization.message(key, SLIDES_HISTORY_FALLBACKS[key], params);
const labels = computed(() => ({
  readonly: message('slides.history.readonly'),
  loading: message('slides.history.loading'),
  failed: message('slides.history.failed'),
  empty: message('slides.history.empty'),
  pages: message('slides.history.pages'),
  previous: message('slides.history.previous'),
  next: message('slides.history.next'),
}));
const viewTabs = computed(() => [
  { id: 'preview', label: message('slides.history.view.preview') },
  { id: 'compare', label: message('slides.history.view.compare') },
]);
const readPreview = () => presentationHistoryIpc.preview({
  documentId: props.documentId, versionId: props.versionId,
});
function selectView(value: string): void {
  store.select(props.documentId, value === 'compare' ? 'compare' : 'preview');
}
</script>
