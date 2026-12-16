import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * AI 写作是否正在进行。
 *
 * 状态属于整个应用，不属于某个编辑器：流式 Markdown 解析器全应用共用一个，
 * 另一篇文档里再写一次同样会替换它，两次的文字会混在一起。
 */
export const useAiWritingStore = defineStore('aiWriting', () => {
  const isWriting = ref(false);

  function setWriting(writing: boolean): void {
    isWriting.value = writing;
  }

  return { isWriting, setWriting };
});
