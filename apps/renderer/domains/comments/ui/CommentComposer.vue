<!-- 新评论、回复与原位修改共用的多行输入框：复用共享 CustomTextarea，自动增高至约 8 行后内部滚动。 -->
<template>
  <div class="comment-composer" :class="{ 'comment-composer--edit': mode === 'edit' }">
    <div
      ref="boxRef"
      class="comment-composer__box"
      :class="{
        'is-edit': mode === 'edit',
        'is-invalid': Boolean(error),
      }"
    >
      <CustomTextarea
        ref="textareaRef"
        class="comment-composer__field"
        control-class="comment-composer__input"
        :model-value="modelValue"
        :placeholder="resolvedPlaceholder"
        :aria-label="resolvedAriaLabel"
        :aria-invalid="error ? 'true' : undefined"
        :disabled="disabled"
        :readonly="submitting"
        :bordered="false"
        :rows="1"
        :auto-grow="true"
        :auto-grow-min-height="24"
        :auto-grow-max-height="164"
        :maxlength="maxLength"
        :aria-expanded="canMention ? mentionMenu.isOpen.value : undefined"
        :aria-controls="mentionMenu.isOpen.value ? menuId : undefined"
        @update:model-value="handleInput"
        @keydown="handleKeydown"
        @keyup="mentionMenu.syncCaret"
        @click="mentionMenu.syncCaret"
        @blur="mentionMenu.leave"
        @compositionstart="isComposing = true"
        @compositionend="isComposing = false"
      />
      <button
        v-if="mode !== 'edit'"
        type="button"
        class="comment-composer__send"
        :disabled="!canSubmit"
        :aria-label="sendButtonLabel"
        :data-linnya-tooltip="sendButtonLabel"
        @click.stop="submit"
      >
        <RunControlIcon action="send" class="comment-composer__send-icon" />
      </button>
    </div>

    <CommentAgentMenu
      v-if="canMention"
      ref="menuRef"
      :menu-id="menuId"
      :open="mentionMenu.isOpen.value"
      :anchor="boxRef"
      :choices="mentionMenu.shownChoices.value"
      @select="mentionMenu.select"
      @close="mentionMenu.close"
    />

    <p v-if="error" class="comment-composer__error" role="alert">
      {{ error }}
    </p>

    <div v-if="mode === 'edit'" class="comment-composer__actions">
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="submitting"
        @click.stop="emit('cancel')"
      >
        {{ message('comments.action.cancel') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        size="sm"
        :disabled="!canSaveEdit"
        @click.stop="submit"
      >
        {{ submitting ? message('comments.action.saving') : message('comments.action.save') }}
      </BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import { DOCUMENT_COMMENT_BODY_MAX_LENGTH } from '@app/schemas';
import { BaseButton, CustomTextarea } from '@linnya/renderer-ui';
import { RunControlIcon } from '@linnya/renderer-ui/icons';
import type { CommentAgentChoice } from '../definitions/commentAgents';
import type { CommentComposerMode } from '../definitions/commentUi';
import { useCommentsMessages } from '../locales/commentMessages';
import CommentAgentMenu from './CommentAgentMenu.vue';
import { useCommentAgentMentionMenu } from './useCommentAgentMentionMenu';

const props = withDefaults(
  defineProps<{
    readonly modelValue: string;
    readonly mode?: CommentComposerMode;
    readonly placeholder?: string;
    readonly ariaLabel?: string;
    /** 修改模式下的原始正文：提交时若与初始内容一致则按取消处理。 */
    readonly initialValue?: string;
    readonly submitting?: boolean;
    readonly disabled?: boolean;
    readonly error?: string | null;
    readonly autofocus?: boolean;
    readonly maxLength?: number;
    /** 输入 @ 能交给谁。修改旧评论不会启动 Agent，这条讨论正在处理时也不能再交，这两种情况不传。 */
    readonly agents?: readonly CommentAgentChoice[];
  }>(),
  {
    mode: 'reply',
    placeholder: '',
    ariaLabel: '',
    initialValue: '',
    submitting: false,
    disabled: false,
    error: null,
    autofocus: false,
    maxLength: DOCUMENT_COMMENT_BODY_MAX_LENGTH,
    agents: () => [],
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  submit: [body: string];
  cancel: [];
  /** 从名单里选了一个 Agent；两个重名时靠它分清是哪一个。 */
  'pick-agent': [agentId: string];
}>();

const { message } = useCommentsMessages();
const textareaRef = ref<{ focus: () => void; select: () => void } | null>(null);
const isComposing = ref(false);
const boxRef = ref<HTMLElement | null>(null);
const menuRef = ref<InstanceType<typeof CommentAgentMenu> | null>(null);
const menuId = `${useId()}-agents`;

const canMention = computed(() => props.mode !== 'edit' && props.agents.length > 0);
const mentionMenu = useCommentAgentMentionMenu({
  body: () => props.modelValue,
  choices: () => (canMention.value ? props.agents : []),
  input: computed(() => boxRef.value?.querySelector('textarea') ?? null),
  write: body => emit('update:modelValue', body),
  picked: agentId => emit('pick-agent', agentId),
});

const trimmedValue = computed(() => props.modelValue.trim());
const canSubmit = computed(() => !props.disabled && !props.submitting && trimmedValue.value.length > 0);
const canSaveEdit = computed(() => !props.disabled && !props.submitting && trimmedValue.value.length > 0);

const resolvedPlaceholder = computed(() => {
  if (props.placeholder) return props.placeholder;
  if (props.mode === 'edit') return message('comments.composer.editPlaceholder');
  if (props.mode === 'new') {
    return message(canMention.value ? 'comments.composer.newAgentPlaceholder' : 'comments.composer.newPlaceholder');
  }
  return message(canMention.value ? 'comments.composer.replyAgentPlaceholder' : 'comments.composer.replyPlaceholder');
});

const resolvedAriaLabel = computed(() => {
  if (props.ariaLabel) return props.ariaLabel;
  if (props.mode === 'new') return message('comments.composer.newAriaLabel');
  if (props.mode === 'edit') return message('comments.composer.editAriaLabel');
  return message('comments.composer.replyAriaLabel');
});

const sendButtonLabel = computed(() =>
  props.submitting ? message('comments.action.sending') : message('comments.action.send'),
);

function submit(): void {
  if (props.disabled || props.submitting) return;
  const body = trimmedValue.value;
  if (body.length === 0) return;
  if (props.mode === 'edit' && body === props.initialValue.trim()) {
    emit('cancel');
    return;
  }
  // 发送中输入框只是只读，不停用；点按钮发送时按钮会变灰。两种情况都让焦点留在输入框，接着写或改都不用再点一次。
  textareaRef.value?.focus();
  emit('submit', body);
}

function handleInput(value: string): void {
  emit('update:modelValue', value);
  mentionMenu.syncCaret();
}

function handleKeydown(event: KeyboardEvent): void {
  // macOS Chromium 下输入法选字回车会报 key=Enter，同时用 isComposing、组合态和 keyCode 229 防误发。
  if (event.isComposing || isComposing.value || event.keyCode === 229) return;
  // 名单开着时这几个键归名单；Esc 只收起名单，输入框和外层的卡片都不动。
  if (mentionMenu.isOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      mentionMenu.close();
      return;
    }
    if (menuRef.value?.onKeyDown(event)) {
      event.stopPropagation();
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    submit();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('cancel');
  }
}

onMounted(() => {
  if (!props.autofocus) return;
  void nextTick(() => textareaRef.value?.focus());
});

defineExpose({
  focus: () => textareaRef.value?.focus(),
  select: () => textareaRef.value?.select(),
});
</script>
