<template>
  <div class="create-menu-container" ref="containerRef">
    <IconButton
      ref="buttonComponentRef"
      class="create-button"
      size="md"
      :label="editorMessage('editor.audioBlock.action.transcribeAndCreate')"
      @click.stop="toggleMenu"
    >
      <AddCircleIcon />
    </IconButton>
    
    <!-- 与工具条菜单同一套：位置和入场方向来自 useAnchoredPosition，菜单表面自带入场，外层只补共享退场。 -->
    <Teleport to="body">
      <DropdownTransition leave-only>
        <div
          v-if="isMenuOpen"
          ref="menuRef"
          :style="menuStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="selectOptions"
            :manual-mode="true"
            :external-trigger-ref="buttonRef"
            min-width="100px"
            @update:model-value="handleSelect"
            @close="handleClose"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { AddCircleIcon } from '@linnya/renderer-ui/icons';
import {
  CustomSelect,
  DropdownTransition,
  IconButton,
  rendererUiOverlayLayer,
  useAnchoredPosition,
} from '@linnya/renderer-ui';
import { useEditorLocalization } from '../../../../ui/useEditorLocalization';
import { buildAudioBlockCreateOptions } from '../../functions/audioBlockPresentation';

const emit = defineEmits(['action']);
const { editorMessage } = useEditorLocalization();

const isMenuOpen = ref(false);
const containerRef = ref(null);
const buttonComponentRef = ref(null);
const buttonRef = computed(() => buttonComponentRef.value?.element ?? null);
const menuRef = ref(null);
// 按钮在块的右上角，菜单右对齐、离按钮 8px；放不下翻到上方，滚动和缩放时跟着按钮走。
const anchored = useAnchoredPosition({
  anchor: buttonRef,
  floating: menuRef,
  open: isMenuOpen,
  placement: { side: 'bottom', align: 'end', gap: 8 },
});
const menuStyle = computed(() => ({ ...anchored.style.value, zIndex: rendererUiOverlayLayer('portalMenu') }));

/**
 * 转换为 CustomSelect 需要的格式
 */
const selectOptions = computed(() => {
  return buildAudioBlockCreateOptions(editorMessage);
});

/**
 * 切换菜单显示
 */
const toggleMenu = () => {
  isMenuOpen.value = !isMenuOpen.value;
};

/**
 * 处理选项选择
 */
const handleSelect = (value) => {
  if (value) {
    emit('action', value);
  }
};

/**
 * 处理关闭
 */
const handleClose = () => {
  isMenuOpen.value = false;
};
</script>
