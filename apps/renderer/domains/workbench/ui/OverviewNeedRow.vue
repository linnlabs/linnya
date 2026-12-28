<template>
  <button
    v-if="item.source === 'need'"
    type="button"
    class="workbench-list-row workbench-need-row"
    :aria-current="selected ? 'true' : undefined"
    data-testid="workbench-need"
    :data-overview-id="item.key"
    :data-need-key="item.key"
    :data-need-kind="item.needItem.need.kind"
    @click="emit('select')"
  >
    <OverviewNeedIcon :kind="item.needItem.need.kind" :group="item.needItem.group" />
    <span v-if="!compact && display.fields.project && display.group !== 'project'" class="workbench-need-row__project">
      <MiddleTruncateText :text="item.projectName" />
    </span>
    <span class="workbench-need-row__subject">
      <span class="workbench-need-row__title">{{ item.needItem.title }}</span>
      <span v-if="!compact && display.fields.note && item.needItem.supplement" class="workbench-need-row__note">
        {{ item.needItem.supplement }}
      </span>
    </span>
    <span
      v-if="!compact && display.fields.kind && display.group !== 'kind'"
      class="workbench-need-row__kind"
      :class="{ 'is-blocking': item.group === 'blocking' }"
    >{{ item.groupLabel }}</span>
    <span v-if="display.fields.wait" class="workbench-need-row__wait">{{ item.needItem.shortWaitingText }}</span>
  </button>

  <button
    v-else
    type="button"
    class="workbench-list-row workbench-need-row workbench-need-row--incoming"
    :class="{ 'is-unread': item.unread, 'is-handled': item.handled }"
    :aria-current="selected ? 'true' : undefined"
    data-testid="workbench-need"
    :data-overview-id="item.key"
    :data-need-key="item.key"
    data-need-kind="incoming"
    :data-incoming-project-id="item.projectId"
    :data-incoming-item-id="item.itemId"
    @click="emit('select')"
  >
    <OverviewNeedIcon kind="incoming" :group="item.handled ? undefined : 'incoming'" />
    <span v-if="!compact && display.fields.project && display.group !== 'project'" class="workbench-need-row__project">
      <MiddleTruncateText :text="item.projectName" />
    </span>
    <span class="workbench-need-row__subject">
      <span
        v-if="item.unread"
        class="workbench-need-row__unread-dot"
        role="img"
        :aria-label="workbenchMessage('workbench.needs.incoming.unread')"
        data-testid="workbench-incoming-unread"
      />
      <span class="workbench-need-row__title">{{ item.title }}</span>
      <span v-if="item.outgoing" class="workbench-need-row__state" data-testid="workbench-incoming-outgoing">
        {{ workbenchMessage('workbench.needs.incoming.outgoing') }}
      </span>
      <span v-if="item.handled" class="workbench-need-row__state" data-testid="workbench-incoming-handled">
        {{ workbenchMessage('workbench.needs.incoming.handled') }}
      </span>
      <span v-if="!compact && display.fields.note && item.supplement" class="workbench-need-row__note">
        {{ item.supplement }}
      </span>
    </span>
    <span
      v-if="!compact && display.fields.kind && display.group !== 'kind'"
      class="workbench-need-row__kind"
    >{{ item.groupLabel }}</span>
    <span v-if="display.fields.wait" class="workbench-need-row__wait">{{ historyTime(item.receivedAt) }}</span>
  </button>
</template>

<script setup lang="ts">
import { useHistoryTime } from '@app/localization';
import { MiddleTruncateText } from '@linnya/renderer-ui';
import type { OverviewDisplay } from '../definitions/overviewDisplay';
import type { OverviewQueueItem } from '../definitions/overviewProjection';
import OverviewNeedIcon from './OverviewNeedIcon.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

defineProps<{
  item: OverviewQueueItem;
  display: OverviewDisplay['needs'];
  compact: boolean;
  selected: boolean;
}>();
const emit = defineEmits<{ select: [] }>();
const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
</script>
