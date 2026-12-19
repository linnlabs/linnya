import { computed } from 'vue';
import type { ConversationReferenceInput } from '@linnya/plugin-host-contract/renderer';
import { generateConversationReferenceId } from '@app/schemas';
import { createConversationReference } from '../../../functions/conversationReferences';
import { useConversationState } from '../../../store/conversationState';
import { useComposerReferenceStore } from '../store/composerReferenceStore';

/**
 * Composer 引用的唯一公开动词出口。
 *
 * 引用实体构造留在 orchestration，feature store 只持有状态并执行同步 action。
 * 不带归属的动词都作用于当前打开的那份草稿。
 */
export function useComposerReferences() {
  const store = useComposerReferenceStore();
  const conversationState = useConversationState();
  const current = () => store.referencesOf(conversationState.composerDraftOwner);
  const setCurrent = (references: ReturnType<typeof current>) =>
    store.setComposerReferences(conversationState.composerDraftOwner, references);
  const removeReference = (id: string) => setCurrent(current().filter(reference => reference.id !== id));

  return {
    references: computed(current),
    addReference: (input: ConversationReferenceInput) => {
      if (input.deduplicationKey) {
        const existing = current().find(reference => reference.pluginId === input.pluginId && reference.kind === input.kind && reference.deduplicationKey === input.deduplicationKey);
        if (existing) return existing.id;
      }
      const id = generateConversationReferenceId();
      setCurrent([...current(), createConversationReference(input, id)]);
      return id;
    },
    removeReference,
    removeOwnedReference: (pluginId: string, id: string) => {
      const reference = current().find(candidate => candidate.id === id);
      if (!reference) return;
      if (reference.pluginId !== pluginId) {
        throw new Error(
          `[composerReferences] 插件不能移除其他 owner 的引用: owner=${pluginId}, referenceOwner=${reference.pluginId}`,
        );
      }
      removeReference(id);
    },
    clearReferences: (draftOwner: string = conversationState.composerDraftOwner) => {
      store.setComposerReferences(draftOwner, []);
    },
    moveReferences: (from: string, to: string) => {
      store.setComposerReferences(to, store.referencesOf(from));
      store.setComposerReferences(from, []);
    },
    removeReferencesByPluginId: (pluginId: string) => {
      store.removeComposerReferencesByPluginId(pluginId);
    },
  };
}
