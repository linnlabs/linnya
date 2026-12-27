<!-- “我的 Agent”末尾的可展开“最近删除”区：无已删除项时不渲染，默认收起。 -->
<template>
  <div v-if="agents.length > 0" class="custom-agent-deleted" data-testid="custom-agent-deleted-section">
    <button
      type="button"
      class="custom-agent-deleted__toggle"
      :aria-expanded="expanded"
      data-testid="custom-agent-deleted-toggle"
      @click="emit('toggle')"
    >
      <ChevronIcon
        :direction="expanded ? 'down' : 'right'"
        class="custom-agent-deleted__chevron"
      />
      <span>{{ customAgentMessage('customAgents.deleted.toggle', { count: agents.length }) }}</span>
    </button>

    <div v-if="expanded" class="custom-agent-deleted__rows" data-testid="custom-agent-deleted-list">
      <div
        v-for="item in agents"
        :key="item.id"
        class="custom-agent-deleted__row"
        data-testid="custom-agent-deleted-row"
      >
        <span class="custom-agent-deleted__avatar">
          <EntityAvatar :icon="item.icon" :color="item.color" :size="36" />
        </span>
        <span class="custom-agent-row__main">
          <span class="custom-agent-row__name custom-agent-deleted__name">{{ item.name }}</span>
          <span class="custom-agent-row__desc">
            {{ formatDeletedAgentRetention(item.deleted_at, nowMs, customAgentMessage) }}
          </span>
        </span>
        <BaseButton
          variant="secondary"
          size="sm"
          :disabled="restoringId !== null"
          data-testid="custom-agent-deleted-restore"
          @click="emit('restore', item)"
        >
          {{ restoringId === item.id
            ? customAgentMessage('customAgents.deleted.restoring')
            : customAgentMessage('customAgents.deleted.restore') }}
        </BaseButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { EntityAvatar } from '@/domains/icon-library';
import { formatDeletedAgentRetention } from '../functions/customAgentRetention';
import type { CustomAgentDeletedItem } from '../orchestration/useRecentlyDeletedCustomAgents';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

defineProps<{
  readonly agents: readonly CustomAgentDeletedItem[];
  readonly expanded: boolean;
  readonly restoringId: string | null;
  readonly nowMs: number;
}>();

const emit = defineEmits<{
  toggle: [];
  restore: [item: CustomAgentDeletedItem];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
</script>
