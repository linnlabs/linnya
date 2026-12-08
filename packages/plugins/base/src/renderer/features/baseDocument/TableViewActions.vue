<script setup lang="ts">
import { useLocalization } from '@app/localization';
import { BaseViewTabs, type BaseViewTabItem } from '../viewTabs';
import { baseText, gridMessage } from '../localization/messages';
import { useViewActions, type ViewActionTarget } from './useViewActions';
const props = defineProps<{
  target: ViewActionTarget;
  views: readonly BaseViewTabItem[];
  activeViewId?: string;
}>();
const emit = defineEmits<{ select: [id?: string] }>();
const { t } = useLocalization();
const { busy, error, clearError, create, rename, duplicate, reorder, remove } = useViewActions(
  () => props.target,
  id => emit('select', id)
);
defineExpose({ error, clearError });
function duplicateView(id: string) {
  const view = props.views.find(v => v.id === id);
  if (view)
    void duplicate(id, t({ ...baseText('base.document.copyName'), params: { name: view.name } }));
}
</script>
<template>
  <BaseViewTabs
    :views="views"
    :active-view-id="activeViewId"
    :disabled="busy"
    :translate="key => t(gridMessage(key))"
    @select="emit('select', $event)"
    @create="create($event, t(baseText(`base.document.${$event}`)), views)"
    @rename="rename($event.viewId, $event.name)"
    @duplicate="duplicateView"
    @reorder="reorder($event, activeViewId)"
    @delete="remove"
  />
</template>
