<template>
  <div class="decision-material">
    <div class="decision-document">
      <DocumentIcon class="decision-document__icon" />
      <div class="decision-document__text">
        <span class="decision-document__title">{{ material.title }}</span>
        <span v-if="noticeKey" class="decision-document__notice">{{ conversationMessage(noticeKey) }}</span>
      </div>
      <div v-if="target" class="decision-document__actions">
        <BaseButton v-if="canPreview" variant="ghost" :aria-expanded="previewing" @click="previewing = !previewing">
          {{ conversationMessage(previewing
            ? 'conversation.decision.material.collapsePreview' : 'conversation.decision.material.preview') }}
        </BaseButton>
        <BaseButton variant="ghost" @click="open">{{ conversationMessage('conversation.decision.material.open') }}</BaseButton>
      </div>
    </div>
    <div v-if="previewing && canPreview && target" class="decision-document__preview">
      <component :is="port.documentPreview" v-bind="target" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { DecisionMaterial, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import { BaseButton } from '@linnya/renderer-ui';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import type { DecisionCardPort, DecisionDocumentPreviewProps } from '../definitions/decisionCardPort';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

const props = defineProps<{
  projectId: string | null;
  material: Extract<DecisionMaterial, { kind: 'document' }>;
  state: DecisionMaterialState;
  port: DecisionCardPort;
}>();

const { conversationMessage } = useConversationLocalization();
const previewing = ref(false);
const openFailed = ref(false);
const target = computed<DecisionDocumentPreviewProps | null>(() => (
  props.projectId === null || props.state === 'missing' ? null
    : { documentId: props.material.node_id, projectId: props.projectId, label: props.material.title }
));
// 只读预览限当前项目；切走后收起，不留一块“不在当前项目”的错误区域。
const canPreview = computed(() => target.value !== null && props.port.canPreviewDocument(target.value.projectId));
const noticeKey = computed<ConversationMessageKey | null>(() => {
  if (openFailed.value) return 'conversation.decision.material.openFailed';
  if (props.state === 'missing') return 'conversation.decision.material.documentMissing';
  return props.state === 'changed' ? 'conversation.decision.material.documentChanged' : null;
});

async function open(): Promise<void> {
  if (!target.value) return;
  try {
    openFailed.value = false;
    await props.port.openDocument(target.value);
  } catch (error: unknown) {
    console.warn('[DecisionCards] 打开材料文档失败', { documentId: target.value.documentId, error });
    openFailed.value = true;
  }
}
</script>
