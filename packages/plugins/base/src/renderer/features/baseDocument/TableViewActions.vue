<script setup lang="ts">
import { BaseButton, CustomSelect, CustomTextInput, Modal } from '@linnya/renderer-ui';
import { useLocalization } from '@app/localization';
import { baseText } from '../localization/messages';
import { useViewActions, type ViewActionTarget } from './useViewActions';
const props = defineProps<{ target: ViewActionTarget }>();
const emit = defineEmits<{ select: [id?: string] }>();
const { t } = useLocalization();
const { form, name, type, busy, error, open, confirm } = useViewActions(
  () => props.target,
  id => emit('select', id)
);
const kinds = ['grid', 'kanban', 'gallery'] as const;
</script>
<template>
  <div class="base-document__actions">
    <BaseButton
      v-for="action in ['addView', 'renameView', 'removeView'] as const"
      :key="action"
      size="sm"
      variant="ghost"
      :disabled="action !== 'addView' && !target.view"
      @click="open(action)"
      >{{ t(baseText(`base.document.${action}`)) }}</BaseButton
    >
  </div>
  <Modal
    v-if="form"
    :is-visible="true"
    :title="t(baseText(`base.document.${form.action}`))"
    width="360px"
    @close="form = undefined"
  >
    <div class="base-document__fields">
      <label v-if="form.action !== 'removeView'"
        >{{ t(baseText('base.document.name')) }}<CustomTextInput v-model="name"
      /></label>
      <p v-else>{{ name }}</p>
      <CustomSelect
        v-if="form.action === 'addView'"
        v-model="type"
        :options="kinds.map(value => ({ value, text: t(baseText(`base.document.${value}`)) }))"
        use-portal-to-body
      />
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #footer
      ><BaseButton size="sm" :disabled="busy || !name.trim()" @click="confirm">{{
        t(baseText('base.grid.action.confirm'))
      }}</BaseButton></template
    >
  </Modal>
</template>
