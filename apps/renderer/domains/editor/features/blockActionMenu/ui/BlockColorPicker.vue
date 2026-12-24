<!-- 块菜单“颜色”子菜单：整块的背景色与文字色。选色、清除都不关菜单，本地记住刚选的颜色。 -->
<template>
  <ColorPickerPanel
    :background-colors="EDITOR_BLOCK_BACKGROUND_COLOR_OPTIONS"
    :text-colors="EDITOR_BLOCK_TEXT_COLOR_OPTIONS"
    :current-background-value="background"
    :current-text-value="text"
    :show-text="!isAtomic"
    :background-title="editorMessage('editor.blockMenu.color.background')"
    :text-title="editorMessage('editor.blockMenu.color.text')"
    :label-resolver="sharedComponentMessage"
    @click.stop
    @select-background="selectBackground"
    @select-text="selectText"
    @clear="clear"
  />
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { ColorPickerPanel, type ColorPickerTarget } from '@linnya/renderer-ui';
import { useSharedComponentLocalization } from '@linnya/renderer-ui/localization';
import {
  EDITOR_BLOCK_BACKGROUND_COLOR_OPTIONS,
  EDITOR_BLOCK_TEXT_COLOR_OPTIONS,
  type EditorBlockColorOption,
} from '../definitions/editorBlockColorPalette';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';

const props = defineProps<{
  readonly currentBackgroundColor?: string | null;
  readonly currentTextColor?: string | null;
  /** 块内有单独上色的文字、有高亮的文字：整块没有单一颜色，不标当前项。 */
  readonly hasInlineTextColor?: boolean;
  readonly hasInlineHighlight?: boolean;
  /** 图片等原子块没有文字，只能改背景。 */
  readonly isAtomic?: boolean;
}>();
const emit = defineEmits<{
  'select-background': [value: string];
  'select-text': [value: string];
  clear: [target: ColorPickerTarget];
}>();
const { editorMessage } = useEditorLocalization();
const { sharedComponentMessage } = useSharedComponentLocalization();

const background = ref(props.currentBackgroundColor ?? (props.hasInlineHighlight ? undefined : null));
const text = ref(props.currentTextColor ?? (props.hasInlineTextColor ? undefined : null));

function selectBackground(color: EditorBlockColorOption): void {
  background.value = color.value;
  emit('select-background', color.value);
}

function selectText(color: EditorBlockColorOption): void {
  text.value = color.value;
  emit('select-text', color.value);
}

function clear(target: ColorPickerTarget): void {
  if (target === 'background') background.value = null;
  else text.value = null;
  emit('clear', target);
}
</script>
