<script setup lang="ts">
import { BaseButton, IconButton } from '@linnya/renderer-ui';
import { CloseIcon, CopyIcon, DeleteIcon, EditIcon } from '@linnya/renderer-ui/icons';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';

const props = withDefaults(
  defineProps<{
    selectedCount: number;
    canEdit?: boolean;
    canDelete: boolean;
    busy?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    canEdit: false,
    busy: false,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  edit: [];
  copy: [];
  delete: [];
  clear: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
</script>

<template>
  <div
    class="base-grid__batch-bar"
    role="region"
    :aria-label="tGrid('base.grid.batch.barAria')"
    data-batch-action-bar="true"
  >
    <span class="base-grid__batch-count" data-batch-selected-count="true">
      {{ tGrid('base.grid.batch.selectedCount', { count: selectedCount }) }}
    </span>

    <div class="base-grid__batch-actions">
      <BaseButton
        v-if="canEdit"
        size="sm"
        variant="ghost"
        :disabled="busy"
        data-batch-action="edit"
        @click="emit('edit')"
      >
        <template #icon>
          <EditIcon aria-hidden="true" />
        </template>
        {{ tGrid('base.grid.batch.edit') }}
      </BaseButton>

      <BaseButton
        size="sm"
        variant="ghost"
        :disabled="busy"
        data-batch-action="copy"
        @click="emit('copy')"
      >
        <template #icon>
          <CopyIcon aria-hidden="true" />
        </template>
        {{ tGrid('base.grid.batch.copy') }}
      </BaseButton>

      <BaseButton
        v-if="canDelete"
        size="sm"
        variant="ghost"
        tone="danger"
        :disabled="busy"
        data-batch-action="delete"
        @click="emit('delete')"
      >
        <template #icon>
          <DeleteIcon aria-hidden="true" />
        </template>
        {{ tGrid('base.grid.batch.delete') }}
      </BaseButton>

      <IconButton
        size="xs"
        variant="ghost"
        :disabled="busy"
        :label="tGrid('base.grid.batch.clearAria')"
        data-batch-action="clear"
        @click="emit('clear')"
      >
        <CloseIcon />
      </IconButton>
    </div>
  </div>
</template>
