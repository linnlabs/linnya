<!-- 说明里指向 Linnya 文档或真实文件的链接：点开就看，提卡后变过的标在链接旁边。 -->
<template>
  <a
    class="conversation-resource-link"
    :class="{ 'is-disabled': missing }"
    :href="missing ? undefined : address"
    :aria-disabled="missing ? 'true' : undefined"
    :title="address"
    @click.prevent="open"
  >
    <DocumentIcon class="conversation-resource-link__icon" />
    <span class="conversation-resource-link__title">{{ title || pinned?.material.title || address }}</span>
    <span v-if="statusKey" class="conversation-resource-link__status">{{ conversationMessage(statusKey) }}</span>
  </a>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import { DECISION_BODY_CONTEXT_KEY } from '../definitions/decisionBodyContext';
import { findDecisionMaterial } from '../functions/findDecisionMaterial';

const props = defineProps<{ href: string; title: string }>();
const context = inject(DECISION_BODY_CONTEXT_KEY);
// 卡片换成另一份说明时，正文重新解析之前可能短暂找不到原来的材料，那一刻只显示文字。
const pinned = computed(() => context ? findDecisionMaterial(context.card.value, props.href) : null);

const { conversationMessage } = useConversationLocalization();
const outcome = ref<'revealed' | 'failed' | null>(null);
const missing = computed(() => pinned.value?.state === 'missing');
const address = computed(() => {
  const target = pinned.value?.material;
  if (!target) return props.href;
  if (target.kind === 'file') return target.locator;
  return target.kind === 'document' ? target.path : target.image.path;
});
const statusKey = computed<ConversationMessageKey | null>(() => {
  if (outcome.value === 'failed') return 'conversation.decision.material.openFailed';
  if (outcome.value === 'revealed') return 'conversation.decision.material.fileRevealed';
  if (missing.value) return 'conversation.decision.material.missing';
  return pinned.value?.state === 'changed' ? 'conversation.decision.material.changed' : null;
});

async function open(): Promise<void> {
  const target = pinned.value?.material;
  if (!context || !target || missing.value) return;
  const card = context.card.value;
  const port = context.port.value;
  try {
    outcome.value = null;
    if (target.kind === 'document') {
      if (card.project_id === null) return;
      await port.openDocument({ documentId: target.node_id, projectId: card.project_id, label: target.title });
      return;
    }
    const result = await port.openFile({ conversationId: card.conversation_id, locator: address.value });
    if (result === 'revealed') outcome.value = 'revealed';
  } catch (error: unknown) {
    console.warn('[DecisionCards] 打开说明里的链接失败', { kind: target.kind, error });
    outcome.value = 'failed';
  }
}
</script>
