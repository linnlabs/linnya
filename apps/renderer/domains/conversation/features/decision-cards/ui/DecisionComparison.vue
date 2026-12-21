<template>
  <figure class="decision-material">
    <figcaption class="decision-material__head">
      <SegmentedTabs
        v-model="mode"
        :tabs="tabs"
        :aria-label="conversationMessage('conversation.decision.material.compareView')"
      />
    </figcaption>
    <!-- 两张都留在页面里：单看时同一位置切换，差别一眼能看出来，也不重新取图。 -->
    <div class="decision-comparison" :class="`is-${mode}`">
      <div v-for="side in views" :key="side.id" v-show="mode === 'side-by-side' || mode === side.id" class="decision-comparison__side">
        <span v-if="mode === 'side-by-side'" class="decision-comparison__label">{{ side.label }}</span>
        <!-- 对比项的整体状态可能始终是“已变化”，另一侧也改动时仍要按新版本重新取图。 -->
        <DecisionImage :key="revision"
          :card-id="cardId" :name="side.label" :image="side.image" :state="side.state" :port="port"
        />
      </div>
    </div>
  </figure>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { DecisionImageRef, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import { SegmentedTabs } from '@linnya/renderer-ui';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import DecisionImage from './DecisionImage.vue';

const props = defineProps<{
  cardId: string;
  revision: string;
  /** 依次是改动前、改动后；`label` 是提卡的一方写的图片说明，可以为空。 */
  sides: readonly { readonly label: string; readonly image: DecisionImageRef; readonly state: DecisionMaterialState }[];
  port: DecisionCardPort;
}>();

const { conversationMessage } = useConversationLocalization();
const mode = ref('side-by-side');
const views = computed(() => [
  { id: 'before', fallback: conversationMessage('conversation.decision.material.before') },
  { id: 'after', fallback: conversationMessage('conversation.decision.material.after') },
].map(({ id, fallback }, index) => ({ ...props.sides[index], id, label: props.sides[index].label || fallback })));
const tabs = computed(() => [
  { id: 'side-by-side', label: conversationMessage('conversation.decision.material.sideBySide') },
  ...views.value.map(({ id, label }) => ({ id, label })),
]);
</script>
