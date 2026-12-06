import { reactive, readonly } from 'vue';

/** 点小节引用跳过去之后，从哪篇来、回到哪篇。 */
export interface DocumentReferenceReturn {
  readonly targetDocumentId: string;
  readonly source: {
    readonly documentId: string;
    readonly projectId: string;
    readonly title: string;
    readonly nodeType: string;
  };
}

// 同一时间只有一个“回到来源”：再点别的引用就换成新的来源。
const state = reactive<{ current: DocumentReferenceReturn | null }>({ current: null });

export const referenceReturnState = readonly(state);

export function setReferenceReturn(value: DocumentReferenceReturn): void {
  state.current = value;
}

export function clearReferenceReturn(): void {
  state.current = null;
}
