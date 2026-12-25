<script setup lang="ts">
import { BaseButton, DETAIL_PANE_CLASSES, LinkButton } from '@linnya/renderer-ui';
import type { GridTranslateFn } from '../../grid';
import {
  formatRecordDetailMessage,
  type RecordDetailMessageKey,
} from '../definitions/recordDetailMessages';
import type {
  RecordHistoryChangeView,
  RecordHistoryEntryView,
} from '../functions/recordHistoryView';

const props = defineProps<{
  entries: readonly RecordHistoryEntryView[];
  truncated: boolean;
  error: string | null;
  canOpenConversation: boolean;
  translate: GridTranslateFn;
}>();

const emit = defineEmits<{
  restore: [change: RecordHistoryChangeView];
  openConversation: [conversationId: string];
}>();

function t(key: RecordDetailMessageKey, params?: Record<string, string>): string {
  return formatRecordDetailMessage(props.translate, key, params);
}
</script>

<template>
  <!-- 改动记录：倒序列出谁、何时、哪列从什么改成什么；恢复旧值走与字段编辑同一条写入路径，记成一次新改动。 -->
  <section :class="DETAIL_PANE_CLASSES.section" data-detail-section="history">
    <h3 :class="DETAIL_PANE_CLASSES.label">{{ t('base.detail.historySection') }}</h3>
    <p v-if="error" :class="DETAIL_PANE_CLASSES.note" role="alert">{{ error }}</p>
    <ol v-else class="base-record-detail__history" :aria-label="t('base.detail.historySection')">
      <li
        v-for="entry in entries"
        :key="entry.key"
        class="base-record-detail__history-entry"
        data-detail-history-entry="true"
      >
        <div class="base-record-detail__history-who">
          <span class="base-record-detail__history-actor">{{ entry.who }}</span>
          <span>{{ entry.when }}</span>
          <LinkButton
            v-if="entry.conversationId && canOpenConversation"
            tone="accent"
            data-detail-history-conversation="true"
            @click="emit('openConversation', entry.conversationId)"
          >
            {{ t('base.detail.historyOpenConversation') }}
          </LinkButton>
          <span v-if="entry.summary" data-detail-history-summary="true">{{ entry.summary }}</span>
        </div>
        <div
          v-for="change in entry.changes"
          :key="change.columnId"
          class="base-record-detail__history-change"
          :data-detail-history-change="change.columnId"
        >
          <span class="base-record-detail__history-column">{{ change.label }}</span>
          <span
            class="base-record-detail__history-values"
            :class="{ 'base-record-detail__history-values--atomic': change.keepValueTogether }"
            :data-detail-history-atomic="change.keepValueTogether ? 'true' : undefined"
          >
            <template v-if="change.beforeText !== null">
              <span class="base-record-detail__history-old base-record-detail__history-value">{{
                change.beforeText
              }}</span>
              <span class="base-record-detail__history-arrow" aria-hidden="true">→</span><wbr />
            </template>
            <span class="base-record-detail__history-value">{{ change.afterText }}</span>
          </span>
          <BaseButton
            v-if="change.restore"
            variant="outline"
            size="sm"
            class="base-record-detail__history-restore"
            :data-linnya-tooltip="
              t('base.detail.historyRestoreTip', { field: change.label, value: change.beforeText ?? '' })
            "
            data-detail-history-restore="true"
            @click="emit('restore', change)"
          >
            {{ t('base.detail.historyRestore') }}
          </BaseButton>
        </div>
      </li>
    </ol>
    <p v-if="truncated" class="base-record-detail__history-tail" data-detail-history-truncated="true">
      {{ t('base.detail.historyTruncated') }}
    </p>
  </section>
</template>
