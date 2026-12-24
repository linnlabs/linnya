<script setup lang="ts">
import {
  BaseButton,
  DROPDOWN_SURFACE_CLASSES,
  PopoverFooter,
  PopoverText,
} from '@linnya/renderer-ui';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridEditConflict } from '../functions/cellEditors';

const props = withDefaults(
  defineProps<{
    conflict: GridEditConflict;
    draft?: string;
    showDraft?: boolean;
    submitting?: boolean;
    variant?: 'floating' | 'embedded';
    translate?: GridTranslateFn;
  }>(),
  {
    draft: '',
    showDraft: false,
    submitting: false,
    variant: 'floating',
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  useLatest: [];
  useMine: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}
</script>

<template>
  <div
    :class="
      variant === 'embedded'
        ? 'base-grid__popover-conflict'
        : [DROPDOWN_SURFACE_CLASSES.root, DROPDOWN_SURFACE_CLASSES.content, 'base-grid__conflict-panel']
    "
    role="alert"
    data-conflict-panel="true"
  >
    <PopoverText kind="title" class="base-grid__conflict-title">
      {{
        conflict.rowMissing
          ? tGrid('base.grid.conflict.titleMissing')
          : tGrid('base.grid.conflict.titleUpdated')
      }}
    </PopoverText>
    <div v-if="!conflict.rowMissing" class="base-grid__conflict-row">
      <PopoverText kind="label" as="span">{{ tGrid('base.grid.conflict.latestLabel') }}</PopoverText>
      <span class="base-grid__conflict-value" data-conflict-latest="true">
        {{ conflict.latestDisplay || tGrid('base.grid.conflict.emptyValue') }}
      </span>
    </div>
    <div v-if="showDraft" class="base-grid__conflict-row">
      <PopoverText kind="label" as="span">{{ tGrid('base.grid.conflict.draftLabel') }}</PopoverText>
      <span class="base-grid__conflict-value" data-conflict-draft="true">
        {{ draft || tGrid('base.grid.conflict.emptyValue') }}
      </span>
    </div>
    <!-- 紧凑浮层按钮按规范用 plain：左次要（用最新的），右主要（强调色 用我的）。 -->
    <PopoverFooter align="end">
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="submitting"
        data-conflict-action="use-latest"
        @mousedown.prevent
        @click="emit('useLatest')"
      >
        {{ tGrid('base.grid.conflict.useLatest') }}
      </BaseButton>
      <BaseButton
        v-if="!conflict.rowMissing"
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="submitting"
        data-conflict-action="use-mine"
        @mousedown.prevent
        @click="emit('useMine')"
      >
        {{ tGrid('base.grid.conflict.useMine') }}
      </BaseButton>
    </PopoverFooter>
  </div>
</template>
