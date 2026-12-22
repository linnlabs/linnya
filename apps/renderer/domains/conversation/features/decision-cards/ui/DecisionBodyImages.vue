<!-- 说明里同一段的图片：两张本机图片显示成前后对比，其余依次排列。 -->
<template>
  <DecisionComparison
    v-if="comparison"
    :card-id="card.id" :revision="card.materials_revision" :sides="comparison" :port="port"
  />
  <div v-else class="decision-materials">
    <template v-for="image in items" :key="image.src">
      <figure v-if="image.pinned" class="decision-material">
        <figcaption v-if="image.alt" class="decision-material__head">{{ image.alt }}</figcaption>
        <DecisionImage
          :key="card.materials_revision"
          :card-id="card.id" :name="image.alt" :image="image.pinned.image" :state="image.pinned.state" :port="port"
        />
      </figure>
      <span v-else>{{ image.fallbackText }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue';
import { describeUnavailableMarkdownImage } from '@linnya/markdown-document-core/block-event-admission';
import type { ConversationMarkdownImage } from '../../../definitions/conversationMarkdownResources';
import { DECISION_BODY_CONTEXT_KEY } from '../definitions/decisionBodyContext';
import { findDecisionMaterial } from '../functions/findDecisionMaterial';
import DecisionComparison from './DecisionComparison.vue';
import DecisionImage from './DecisionImage.vue';

const props = defineProps<{ images: readonly ConversationMarkdownImage[] }>();
const context = inject(DECISION_BODY_CONTEXT_KEY);
if (!context) throw new Error('决策卡说明里的图片必须由 DecisionBody 渲染');
const { card, port } = context;

const items = computed(() => props.images.map(({ src, alt }) => {
  const found = findDecisionMaterial(card.value, src);
  // 卡片换成另一份说明时，正文重新解析之前可能短暂对不上材料，那一刻只显示文字，不请求没有固定过的地址。
  const { text: fallbackText } = describeUnavailableMarkdownImage({ src, caption: alt });
  return { src, alt, fallbackText, pinned: found?.material.kind === 'image' ? { image: found.material.image, state: found.state } : null };
}));
const comparison = computed(() => {
  if (items.value.length !== 2) return null;
  const sides = items.value.flatMap(({ alt, pinned }) => pinned ? [{ label: alt, ...pinned }] : []);
  return sides.length === 2 ? sides : null;
});
</script>
