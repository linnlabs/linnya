import type { OneShotInput, OneShotPurpose } from '@app/schemas';

export interface OneShotDefinition<P extends OneShotPurpose> {
  readonly systemPrompt: () => string;
  readonly userMessage: (input: OneShotInput<P>) => string;
  readonly processResponse: (text: string) => string;
}

// 保留用途与输入的对应关系，不能把任意用途的数据交给另一种模板。
export type OneShotData<P extends OneShotPurpose> = {
  [K in P]: { purpose: K; input: OneShotInput<K> };
}[P];
