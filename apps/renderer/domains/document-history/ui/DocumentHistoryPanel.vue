<template>
  <Modal
    :is-visible="isVisible"
    :title="message('history.title')"
    width="1100px"
    max-width="94vw"
    height="min(760px, 88dvh)"
    scroll-mode="content"
    :close-on-esc="!confirming"
    @close="emit('close')"
    @after-leave="emit('after-leave')"
  >
    <div class="document-history-content">
      <div class="document-history-toolbar">
        <span>{{ message('history.readonly') }}</span>
        <BaseButton
          variant="plain"
          :disabled="state.phase !== 'ready' || confirming"
          @click="controller.load()"
        >
          <template #icon><RefreshIcon aria-hidden="true" /></template>
{{ message('history.refresh') }}
        </BaseButton>
      </div>
      <p v-if="state.restored" class="document-history-notice" role="status">
        {{ message('history.restored') }}
      </p>
      <p v-if="state.phase === 'restoring'" class="document-history-notice" role="status">
        {{ message('history.restoreInProgress') }}
      </p>
      <div v-if="state.error" class="document-history-error" role="alert">
        {{ message(`history.error.${state.error}`) }}
      </div>
      <p v-if="state.phase === 'loading'">{{ message('history.loading') }}</p>
      <div v-else class="document-history-body" :inert="confirming || state.phase === 'restoring'">
        <nav class="document-history-list" :aria-label="message('history.title')">
          <button
            v-for="version in state.recent"
            :key="version.versionId"
            type="button"
            class="document-history-version"
            :class="{ 'is-selected': state.selectedId === version.versionId }"
            :disabled="state.phase === 'restoring'"
            @click="controller.select(version.versionId)"
          >
            <span>{{ formatTime(version.createdAt) }}</span
            ><small v-if="version.isCurrent">{{ message('history.current') }}</small>
            <small v-if="version.restoredFrom">
              {{
                message('history.restoredFrom', {
                  time: formatTime(version.restoredFrom.createdAt),
                })
              }}
            </small>
          </button>
          <details v-if="state.earlier.length">
            <summary>{{ message('history.earlier') }}</summary>
            <button
              v-for="version in state.earlier"
              :key="version.versionId"
              type="button"
              class="document-history-version"
              :class="{ 'is-selected': state.selectedId === version.versionId }"
              :disabled="state.phase === 'restoring'"
              @click="controller.select(version.versionId)"
            >
              {{ formatTime(version.createdAt) }}
              <small v-if="version.restoredFrom">
                {{
                  message('history.restoredFrom', {
                    time: formatTime(version.restoredFrom.createdAt),
                  })
                }}
              </small>
            </button>
          </details>
          <p v-if="!state.recent.length">{{ message('history.empty') }}</p>
        </nav>
        <div class="document-history-preview">
          <component
            :is="previewComponent"
            v-if="state.selectedId"
            :key="state.selectedId"
            :document-id="documentId"
            :version-id="state.selectedId"
          />
        </div>
      </div>
    </div>
    <template #footer>
      <div class="document-history-footer">
        <ActionButtons
          :primary-action-text="
            message(state.phase === 'restoring' ? 'history.restoring' : 'history.restore')
          "
          :secondary-action-text="message('history.close')"
          :show-secondary-action="true"
          :is-primary-action-disabled="!canRestore || confirming"
          @primary-click="confirming = true"
          @secondary-click="emit('close')"
        />
      </div>
    </template>
  </Modal>
  <AlertDialog
    :visible="confirming"
    :title="message('history.restore')"
    :message="message('history.confirm')"
    :sections="confirmationSections"
    :confirm-text="message('history.restore')"
    :cancel-text="message('history.cancel')"
    :is-confirmation="true"
    @confirm="confirmRestore"
    @cancel="confirming = false"
    @close="confirming = false"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type Component } from 'vue';
import { ActionButtons, AlertDialog, BaseButton, Modal } from '@linnya/renderer-ui';
import { RefreshIcon } from '@linnya/renderer-ui/icons';
import { createHistoryPanelState } from '../store/historyPanelState';
import { createHistoryPanelController } from '../orchestration/createHistoryPanelController';
import { historyPanelIpc } from '../infrastructure/historyPanelIpc';
import { useHistoryMessages } from '../locales/historyMessages';

const props = withDefaults(defineProps<{
  /** 默认显示；宿主用 useModalPresence 挂载时传入，关闭时先变为 false 播放离场，after-leave 后再卸载。 */
  isVisible?: boolean;
  documentId: string;
  previewComponent: Component;
  clientSessionId?: string;
}>(), { isVisible: true });
const emit = defineEmits<{ close: []; 'after-leave': [] }>();
const { message, locale } = useHistoryMessages();
const store = createHistoryPanelState();
const { state } = store;
const controller = createHistoryPanelController(props.documentId, store, historyPanelIpc, props.clientSessionId);
const confirming = ref(false);
const confirmationSections = computed(() => [
  {
    title: message('history.confirmDetails'),
    items: [
      message('history.confirmNewer'),
      message('history.confirmRecent'),
      message('history.confirmOlder'),
      message('history.confirmDraft'),
    ],
  },
]);
const canRestore = computed(
  () =>
    state.value.phase === 'ready' &&
    !!state.value.selectedId &&
    state.value.selectedId !== state.value.recent[0]?.versionId
);
const formatTime = (timestamp: number) =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }).format(
    timestamp
  );
function confirmRestore() {
  confirming.value = false;
  void controller.restore();
}
onMounted(() => {
  void controller.load();
});
onBeforeUnmount(controller.close);
</script>
