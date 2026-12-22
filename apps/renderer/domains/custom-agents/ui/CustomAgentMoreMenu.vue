<!-- “更多”菜单：挂到 body，不被滚动的页面裁切。列表行与编辑页共用。 -->
<template>
  <CustomSelect
    class="custom-agent-more"
    semantic-role="menu"
    variant="minimal"
    min-width="136px"
    options-align="end"
    hide-arrow
    use-portal-to-body
    :bordered="false"
    :model-value="null"
    :options="options"
    :trigger-aria-label="customAgentMessage('customAgents.more')"
    :trigger-tooltip="customAgentMessage('customAgents.more')"
    :class-names="{ trigger: 'custom-agent-more__trigger' }"
    @update:model-value="action => action && emit('select', action)"
  >
    <template #selected-value><MoreIcon class="custom-agent-more__icon" /></template>
  </CustomSelect>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CustomSelect, type CustomSelectOption } from '@linnya/renderer-ui';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import type { CustomAgentMessageKey } from '../definitions/customAgentMessageCatalog';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';

export type CustomAgentMenuAction = 'edit' | 'history' | 'duplicate' | 'delete';

const props = defineProps<{ readonly actions: readonly CustomAgentMenuAction[] }>();
const emit = defineEmits<{ select: [action: CustomAgentMenuAction] }>();

const { customAgentMessage } = useCustomAgentLocalization();

const LABELS = {
  edit: 'customAgents.action.edit',
  history: 'customAgents.action.history',
  duplicate: 'customAgents.action.duplicate',
  delete: 'customAgents.action.delete',
} as const satisfies Record<CustomAgentMenuAction, CustomAgentMessageKey>;

const options = computed<CustomSelectOption<CustomAgentMenuAction>[]>(() => props.actions.map(action => ({
  value: action,
  text: customAgentMessage(LABELS[action]),
  ...(action === 'delete' ? { variant: 'danger' as const } : {}),
})));
</script>
