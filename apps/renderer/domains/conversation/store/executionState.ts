/**
 * 不属于任何一次运行的错误提示，例如发送前校验、插件请求被拒。
 *
 * 前台运行的状态和取消都在 `features/interactive-run/`，按对话分区；批注写回由
 * `annotationRunExecutionStore` 持有。这里不保存运行状态，也不提供取消。
 */
import { ref } from 'vue';
import { defineStore } from 'pinia';

export const useExecutionState = defineStore('executionState', () => {
  const error = ref<string | null>(null);

  const setError = (errorMessage: string | null): void => {
    error.value = errorMessage;
    if (errorMessage) {
      console.error('[ExecutionState] 错误:', errorMessage);
    }
  };

  const clearError = (): void => {
    setError(null);
  };

  return { error, setError, clearError };
});
