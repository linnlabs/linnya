<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panel"
      :show="open"
      inset="content"
      class="reading-typography-panel"
      role="dialog"
      :aria-label="editorMessage('editor.readingTypography.title')"
      :style="style"
    >
      <header class="reading-typography-panel__header">
        <PopoverText kind="title" as="h5">
          {{ editorMessage('editor.readingTypography.title') }}
        </PopoverText>
        <BaseButton
          variant="plain"
          size="sm"
          :disabled="isDefault"
          @click="store.reset()"
        >
          {{ editorMessage('editor.readingTypography.reset') }}
        </BaseButton>
      </header>
      <p class="reading-typography-panel__hint">
        {{ editorMessage('editor.readingTypography.hint') }}
      </p>

      <fieldset class="reading-typography-panel__group">
        <PopoverText kind="label" as="legend" class="reading-typography-panel__legend">
          {{ editorMessage('editor.readingTypography.size') }}
        </PopoverText>
        <OptionGroup
          stretch
          :model-value="String(store.fontSize)"
          :options="sizeOptions"
          :label="editorMessage('editor.readingTypography.size')"
          @update:model-value="selectSize"
        />
        <p class="reading-typography-panel__shortcut">
          {{ editorMessage('editor.readingTypography.shortcuts', shortcutLabels) }}
        </p>
      </fieldset>

      <fieldset class="reading-typography-panel__group">
        <PopoverText kind="label" as="legend" class="reading-typography-panel__legend">
          {{ editorMessage('editor.readingTypography.font') }}
        </PopoverText>
        <div class="reading-typography-panel__fonts">
          <CustomRadio
            v-for="font in fontOptions"
            :key="font.id"
            :model-value="store.font"
            :value="font.id"
            name="reading-typography-font"
            @update:model-value="store.setFont"
          >
            <span
              class="reading-typography-panel__font"
              :style="{ fontFamily: font.stack ?? undefined }"
            >{{ font.label }}</span>
            <span class="reading-typography-panel__font-note">{{ font.note }}</span>
          </CustomRadio>
        </div>
      </fieldset>
    </DropdownPanel>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { BaseButton, CustomRadio, DropdownPanel, OptionGroup, PopoverText, useAnchoredPosition } from '@linnya/renderer-ui';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { READING_FONT_SIZES, READING_FONTS } from '../definitions/readingTypography';
import { isDefaultReadingTypography, readReadingFontStack, readReadingShortcutLabels } from '../functions/readingTypography';
import { isMacPlatform } from '@/shared/utils/platform';
import { useReadingTypographyStore } from '../store/readingTypographyStore';

// 文档“⋯”菜单里选“阅读排版”后，在同一个按钮下展开；改动即时生效，点外面或 Esc 关闭。
const props = defineProps<{ open: boolean; anchor: HTMLElement | null }>();
const emit = defineEmits<{ close: [] }>();

const store = useReadingTypographyStore();
const { editorMessage } = useEditorLocalization();
const panel = ref<InstanceType<typeof DropdownPanel> | null>(null);
const floating = computed(() => panel.value?.element ?? null);
const { style } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating,
  open: () => props.open,
  placement: { align: 'end' },
});

const isDefault = computed(() => isDefaultReadingTypography({ fontSize: store.fontSize, font: store.font }));
const sizeOptions = computed(() => READING_FONT_SIZES.map(size => ({
  value: String(size),
  label: editorMessage(`editor.readingTypography.size.${size}`),
})));
const shortcutLabels = readReadingShortcutLabels(isMacPlatform());
// 每种字体用它自己显示名字，选之前就能看出样子。
const fontOptions = computed(() => READING_FONTS.map(font => ({
  id: font,
  label: editorMessage(`editor.readingTypography.font.${font}`),
  note: editorMessage(`editor.readingTypography.font.${font}.note`),
  stack: readReadingFontStack(font),
})));

function selectSize(value: string): void {
  const size = READING_FONT_SIZES.find(candidate => String(candidate) === value);
  if (size) store.setFontSize(size);
}

const handlePointerDown = (event: PointerEvent): void => {
  const target = event.target;
  if (!(target instanceof Node)) return;
  // 点“⋯”按钮由菜单自己开关，不在这里关。
  if (floating.value?.contains(target) || props.anchor?.contains(target)) return;
  emit('close');
};
const handleKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') emit('close');
};
const stopListening = (): void => {
  document.removeEventListener('pointerdown', handlePointerDown, true);
  document.removeEventListener('keydown', handleKeydown);
};
watch(() => props.open, open => {
  stopListening();
  if (!open) return;
  document.addEventListener('pointerdown', handlePointerDown, true);
  document.addEventListener('keydown', handleKeydown);
});
onBeforeUnmount(stopListening);
</script>
