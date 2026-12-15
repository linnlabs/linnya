<template>
  <section class="slides-draft-failure-log">
    <div class="slides-draft-failure-log__toolbar">
      <button
        type="button"
        class="slides-draft-failure-log__toggle"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <ChevronIcon
          direction="right"
          class="slides-draft-failure-log__chevron"
          :class="{ 'is-expanded': expanded }"
        />
        <span>{{ titleLabel }}</span>
      </button>

      <IconButton
        class="slides-draft-failure-log__copy"
        :class="{
          'is-copied': copyFeedback === 'copied',
          'is-failed': copyFeedback === 'failed',
        }"
        :label="copyButtonTitle"
        @click="copyLog"
      >
        <CopyIcon :copied="copyFeedback === 'copied'" />
      </IconButton>
    </div>

    <pre
      v-if="expanded"
      class="slides-draft-failure-log__content"
    >{{ log }}</pre>
  </section>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, ref } from 'vue';
import { useLocalization } from '@app/localization';
import { IconButton, useTimer } from '@linnya/renderer-ui';
import { ChevronIcon, CopyIcon } from '@linnya/renderer-ui/icons';
import { DOCUMENT_BUILD_FAILURE_FALLBACKS } from '../definitions/documentBuildFailureMessages';

const props = defineProps<{
  log: string;
}>();

const COPY_FEEDBACK_DURATION_MS = 2_000;

const expanded = ref(false);
const copyFeedback = ref<'idle' | 'copied' | 'failed'>('idle');
const scope = getCurrentScope();
const copyFeedbackTimer = useTimer();

const localization = useLocalization();
const message = (key: keyof typeof DOCUMENT_BUILD_FAILURE_FALLBACKS): string =>
  localization.message(key, DOCUMENT_BUILD_FAILURE_FALLBACKS[key]);
const titleLabel = computed(() => message('slides.buildFailureLog.title'));
const copyButtonTitle = computed(() => {
  if (copyFeedback.value === 'copied') return message('slides.buildFailureLog.copied');
  if (copyFeedback.value === 'failed') return message('slides.buildFailureLog.copyFailed');
  return message('slides.buildFailureLog.copy');
});

function settleCopyFeedback(next: 'copied' | 'failed'): void {
  // 写剪贴板可能晚于错误面板关闭，不能在作用域释放后再开始计时。
  if (!scope?.active) return;
  copyFeedback.value = next;
  copyFeedbackTimer.start(() => {
    copyFeedback.value = 'idle';
  }, COPY_FEEDBACK_DURATION_MS);
}

async function copyLog(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.log);
    settleCopyFeedback('copied');
  } catch (error: unknown) {
    console.error('[SlidesDraftFailureLog] 复制错误日志失败', { error });
    settleCopyFeedback('failed');
  }
}
</script>
