import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { getRendererPersistStorage } from '../persistence/rendererPersistStorage';

export const useAiSettingsStore = defineStore('aiSettings', () => {
  // 自动补全总开关，默认关闭
  const isAutocompleteEnabled = ref(false);
  // 段落内补全开关，默认开启
  const isIntraParagraphCompletionEnabled = ref(true);
  // 延迟等级 (1-5), 默认中等
  const delayLevel = ref(3);
  // 频率等级 (1-6), 默认中等触发 (等级3)
  const frequencyLevel = ref(3);
  // 手动程序化禁用 Autocomplete 的标志（兼容显式布尔开关）
  const isManuallyProgrammaticallyDisabled = ref(false);
  // 并发暂停自动补全的引用计数（例如写作途中再次触发写作，先结束的一次不得提前解除暂停）
  const programmaticDisableCount = ref(0);
  const isProgrammaticallyDisabled = computed(
    () => isManuallyProgrammaticallyDisabled.value || programmaticDisableCount.value > 0,
  );
  // 补全长度偏好 (1=短, 2=中, 3=长)
  const completionLengthLevel = ref(2);

  // 触发延迟 (毫秒)
  const autocompleteDebounceMs = computed(() => {
    switch (delayLevel.value) {
      case 1: return 4000;
      case 2: return 2500;
      case 3: return 1500;
      case 4: return 1000;
      case 5: return 500;
      default: return 1500;
    }
  });

  // 最小触发间隔 (毫秒), 基于 frequencyLevel
  const minTimeBetweenSuggestionsMs = computed(() => {
    const getRandomInRange = (min: number, max: number, seed: number): number => {
      const seedValue = (seed * 9301 + 49297) % 233280;
      const rnd = seedValue / 233280;
      return Math.floor(min + rnd * (max - min));
    };

    switch (frequencyLevel.value) {
      case 1: return getRandomInRange(150, 210, 1) * 1000;
      case 2: return getRandomInRange(45, 75, 2) * 1000;
      case 3: return getRandomInRange(15, 30, 3) * 1000;
      case 4: return getRandomInRange(5, 12, 4) * 1000;
      case 5: return 3 * 1000;
      case 6: return 0;
      default: return 0;
    }
  });

  // 获取对应的补全长度提示
  const completionLengthPromptHint = computed(() => {
    switch (completionLengthLevel.value) {
      case 1: return 'Output exactly 1 short sentence.';
      case 2: return 'Output 2-3 sentences.';
      case 3: return 'Output a full paragraph.';
      default: return 'Output 2-3 sentences.';
    }
  });

  function updateAutocompleteEnabled(value: boolean): void {
    isAutocompleteEnabled.value = Boolean(value);
  }

  function updateIntraParagraphCompletionEnabled(value: boolean): void {
    isIntraParagraphCompletionEnabled.value = Boolean(value);
  }

  function updateDelayLevel(value: number | string): void {
    const numValue = typeof value === 'number' ? value : parseInt(value, 10);
    if (!Number.isNaN(numValue) && numValue >= 1 && numValue <= 5) {
      delayLevel.value = numValue;
    }
  }

  function updateFrequencyLevel(value: number | string): void {
    const numValue = typeof value === 'number' ? value : parseInt(value, 10);
    if (!Number.isNaN(numValue) && numValue >= 1 && numValue <= 6) {
      frequencyLevel.value = numValue;
    }
  }

  function setProgrammaticAutocompleteDisabled(disabled: boolean): void {
    isManuallyProgrammaticallyDisabled.value = Boolean(disabled);
  }

  /**
   * 申请一次程序化暂停自动补全，返回幂等的释放函数。
   * 多次重叠调用以引用计数维护，直到全部持有者释放才恢复自动补全。
   */
  function acquireProgrammaticAutocompleteDisable(): () => void {
    programmaticDisableCount.value += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      programmaticDisableCount.value = Math.max(0, programmaticDisableCount.value - 1);
    };
  }

  function updateCompletionLengthLevel(value: number | string): void {
    const numValue = typeof value === 'number' ? value : parseInt(value, 10);
    if (!Number.isNaN(numValue) && numValue >= 1 && numValue <= 3) {
      completionLengthLevel.value = numValue;
    }
  }

  return {
    isAutocompleteEnabled,
    isIntraParagraphCompletionEnabled,
    delayLevel,
    frequencyLevel,
    isProgrammaticallyDisabled,
    completionLengthLevel,
    autocompleteDebounceMs,
    minTimeBetweenSuggestionsMs,
    completionLengthPromptHint,
    updateAutocompleteEnabled,
    updateIntraParagraphCompletionEnabled,
    updateDelayLevel,
    updateFrequencyLevel,
    setProgrammaticAutocompleteDisabled,
    acquireProgrammaticAutocompleteDisable,
    updateCompletionLengthLevel,
  };
}, {
  persist: {
    key: 'ai-settings',
    storage: getRendererPersistStorage(),
    // isProgrammaticallyDisabled 是临时状态，不需要持久化
    pick: [
      'isAutocompleteEnabled',
      'isIntraParagraphCompletionEnabled',
      'delayLevel',
      'frequencyLevel',
      'completionLengthLevel',
    ],
  },
});
