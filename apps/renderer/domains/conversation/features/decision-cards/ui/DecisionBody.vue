<!-- 决策卡的说明：用对话正文的同一个渲染器，图片和文件换成按提卡时固定的那一份。 -->
<template>
  <MarkstreamRenderer class="decision-card__body" :content="card.proposal.body" />
</template>

<script setup lang="ts">
import { computed, provide } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { CONVERSATION_MARKDOWN_RESOURCES_KEY } from '../../../definitions/conversationMarkdownResources';
import MarkstreamRenderer from '../../../ui/message/components/MarkstreamRenderer.vue';
import { DECISION_BODY_CONTEXT_KEY } from '../definitions/decisionBodyContext';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import { findDecisionMaterial } from '../functions/findDecisionMaterial';
import DecisionBodyImages from './DecisionBodyImages.vue';
import DecisionBodyLink from './DecisionBodyLink.vue';

const props = defineProps<{ card: DecisionCard; port: DecisionCardPort }>();
provide(DECISION_BODY_CONTEXT_KEY, { card: computed(() => props.card), port: computed(() => props.port) });
provide(CONVERSATION_MARKDOWN_RESOURCES_KEY, {
  images: DecisionBodyImages,
  link: DecisionBodyLink,
  ownsLink: href => findDecisionMaterial(props.card, href) !== null,
});
</script>
