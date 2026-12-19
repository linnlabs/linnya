<template>
  <button
    v-if="view.status === 'ready'"
    type="button"
    class="decision-image"
    :style="frameStyle"
    :aria-label="conversationMessage('conversation.decision.material.enlarge', { name })"
    @click="open"
  >
    <img :src="view.url" :alt="name" draggable="false" @load="rememberSize">
  </button>
  <Skeleton v-else-if="view.status === 'loading'" :label="conversationMessage('conversation.decision.material.imageLoading')">
    <SkeletonBlock class="decision-image" :style="frameStyle" height="auto" />
  </Skeleton>
  <button v-else-if="view.status === 'failed'" type="button" class="decision-image is-notice" @click="reload">
    <RefreshIcon />{{ conversationMessage('conversation.decision.material.imageFailed') }}
  </button>
  <div v-else class="decision-image is-notice">
    <DocumentErrorIcon />
    {{ conversationMessage(view.status === 'missing'
      ? 'conversation.decision.material.imageMissing' : 'conversation.decision.material.imageChanged') }}
  </div>

  <ImagePreviewModal
    :is-visible="enlarged && view.status === 'ready'"
    :src="view.status === 'ready' ? view.url : ''"
    :alt="name"
    :source-element="sourceElement"
    @close="enlarged = false"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { DecisionImageRef, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import { ImagePreviewModal, Skeleton, SkeletonBlock, useImagePreviewSource } from '@linnya/renderer-ui';
import { DocumentErrorIcon, RefreshIcon } from '@linnya/renderer-ui/icons';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import { readDecisionImageAspect, rememberDecisionImageAspect } from '../store/decisionImageAspects';
import { useDecisionImage } from '../orchestration/useDecisionImage';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';

const props = defineProps<{
  cardId: string;
  name: string;
  image: DecisionImageRef;
  state: DecisionMaterialState;
  port: DecisionCardPort;
}>();

const { conversationMessage } = useConversationLocalization();
const { view, reload } = useDecisionImage({
  cardId: () => props.cardId, image: () => props.image, state: () => props.state, port: () => props.port,
});
const { sourceElement, rememberSource } = useImagePreviewSource();
const enlarged = ref(false);
const frameStyle = computed(() => ({ 'aspect-ratio': readDecisionImageAspect(props.image.sha256) }));

function open(event: MouseEvent): void {
  rememberSource(event);
  enlarged.value = true;
}

function rememberSize(event: Event): void {
  if (event.target instanceof HTMLImageElement) {
    rememberDecisionImageAspect(props.image.sha256, event.target.naturalWidth, event.target.naturalHeight);
  }
}
</script>
