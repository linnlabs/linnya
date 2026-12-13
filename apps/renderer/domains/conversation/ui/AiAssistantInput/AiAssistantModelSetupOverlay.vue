<template>
  <button
    type="button"
    class="ai-assistant-input__model-setup-overlay"
    :aria-label="conversationMessage('conversation.input.model.configure')"
    @click="emit('configure')"
  >
    <!--
      外层蒙版约束光的轮廓，内部旋转对称锥形渐变由合成器驱动沿描边绕行。
      不能省掉蒙版：圆角矩形轮廓必须由环形蒙版裁切才能贴合四处转角。
    -->
    <span
      class="ai-assistant-input__model-setup-border-flow-track"
      aria-hidden="true"
    >
      <span class="ai-assistant-input__model-setup-border-flow-beam" />
    </span>
    <span class="ai-assistant-input__model-setup-content">
      <span
        class="ai-assistant-input__model-setup-dot"
        aria-hidden="true"
      />
      <span class="ai-assistant-input__model-setup-label">
        {{ conversationMessage('conversation.input.model.configure') }}
      </span>
      <ChevronIcon
        direction="right"
        class="ai-assistant-input__model-setup-arrow"
        aria-hidden="true"
      />
    </span>
  </button>
</template>

<script setup lang="ts">
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { useConversationLocalization } from '../useConversationLocalization';

const emit = defineEmits<{ configure: [] }>();
const { conversationMessage } = useConversationLocalization();
</script>
