// @vitest-environment jsdom
import { createApp } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createPersistedState } from 'pinia-plugin-persistedstate';
import { beforeEach, describe, expect, it } from 'vitest';
import { ONE_SHOT_PURPOSES } from '@app/schemas';

import { useModelPurposeBindingsStore } from './modelPurposeBindingsStore';

describe('model purpose bindings store', () => {
  beforeEach(() => {
    localStorage.clear();
    const pinia = createPinia();
    pinia.use(createPersistedState());
    createApp({}).use(pinia);
    setActivePinia(pinia);
  });

  it('按模型记住独立的推理强度，并在切回模型时恢复', () => {
    const store = useModelPurposeBindingsStore();

    store.setPrimaryModel('gpt');
    store.setPrimaryReasoningEffort('gpt', 'high');
    store.setPrimaryModel('deepseek');
    store.setPrimaryReasoningEffort('deepseek', 'low');

    store.setPrimaryModel('gpt');
    expect(store.primaryReasoningEffort).toBe('high');
    store.setPrimaryModel('deepseek');
    expect(store.primaryReasoningEffort).toBe('low');
  });

  it('删除模型绑定时一并清除它的推理强度偏好', () => {
    const store = useModelPurposeBindingsStore();
    store.setPrimaryModel('gpt');
    store.setPrimaryReasoningEffort('gpt', 'high');

    store.forgetPrimaryReasoningEffort('gpt');

    expect(store.primaryReasoningEffortsByModelId).toEqual({});
  });

  it('升级后仍可从持久化 key "models" 恢复五个一次性用途已保存的模型选择', () => {
    const savedSelections = Object.fromEntries(
      ONE_SHOT_PURPOSES.map(purpose => [purpose, `saved-${purpose}`]),
    );
    localStorage.setItem(
      'models',
      JSON.stringify({
        primaryModelId: 'saved-primary',
        auxiliaryModelIds: savedSelections,
      }),
    );

    const freshPinia = createPinia();
    freshPinia.use(createPersistedState());
    createApp({}).use(freshPinia);
    setActivePinia(freshPinia);

    const store = useModelPurposeBindingsStore();
    expect(store.$id).toBe('models');
    expect(store.primaryModelId).toBe('saved-primary');
    for (const purpose of ONE_SHOT_PURPOSES) {
      expect(store.auxiliaryModelIds[purpose]).toBe(`saved-${purpose}`);
    }
  });
});
