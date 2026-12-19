<template>
  <div class="decision-materials">
    <template v-for="(material, index) in materials" :key="index">
      <figure v-if="material.kind === 'image'" class="decision-material">
        <figcaption class="decision-material__head">{{ material.title }}</figcaption>
        <DecisionImage :key="revision" :card-id="cardId" :name="material.title" :image="material.image" :state="states[index]" :port="port" />
      </figure>
      <DecisionComparison
        v-else-if="material.kind === 'comparison'"
        :card-id="cardId" :revision="revision" :material="material" :state="states[index]" :port="port"
      />
      <DecisionDocument
        v-else
        :project-id="projectId" :material="material" :state="states[index]" :port="port"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import type { DecisionMaterial, DecisionMaterialState } from '@app/schemas/conversation-decisions';
import type { DecisionCardPort } from '../definitions/decisionCardPort';
import DecisionComparison from './DecisionComparison.vue';
import DecisionDocument from './DecisionDocument.vue';
import DecisionImage from './DecisionImage.vue';

defineProps<{
  cardId: string;
  revision: string;
  projectId: string | null;
  materials: readonly DecisionMaterial[];
  states: readonly DecisionMaterialState[];
  port: DecisionCardPort;
}>();
</script>
