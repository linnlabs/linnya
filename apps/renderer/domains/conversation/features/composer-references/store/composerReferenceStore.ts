import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { ConversationReference } from '../../../types';

/** Composer 引用的 feature 级状态，按草稿归属各存一份，只持有状态并执行同步更新。 */
export const useComposerReferenceStore = defineStore('conversation-composer-references', () => {
  const referencesByDraftOwner = ref<Record<string, ConversationReference[]>>({});

  const referencesOf = (owner: string): ConversationReference[] => referencesByDraftOwner.value[owner] ?? [];

  const setComposerReferences = (owner: string, references: ConversationReference[]) => {
    if (references.length > 0) referencesByDraftOwner.value[owner] = references;
    else delete referencesByDraftOwner.value[owner];
  };

  const removeComposerReferencesByPluginId = (pluginId: string) => {
    for (const owner of Object.keys(referencesByDraftOwner.value)) {
      setComposerReferences(owner, referencesOf(owner).filter(reference => reference.pluginId !== pluginId));
    }
  };

  return { referencesOf, setComposerReferences, removeComposerReferencesByPluginId };
});
