<template>
  <v-group
    :__use-strict-mode="true"
    :config="groupConfig"
  >
    <v-rect v-if="backdropConfig" :__use-strict-mode="true" :config="backdropConfig" />
    <component
      :is="primitiveComponent"
      :__use-strict-mode="true"
      :config="instruction.config"
    />

    <KonvaTextNode
      v-if="node.innerText && !hideText"
      :node="innerTextNode"
    />
  </v-group>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue';
import { VEllipse, VGroup, VLine, VPath, VRect } from '../konvaComponents';
import type { ShapeRenderNode, TextRenderNode } from '../../../../types/render';
import KonvaTextNode from './KonvaTextNode.vue';
import {
  buildShapeBackdropConfig,
  buildInnerTextNode,
  buildShapeGroupConfig,
  buildShapeRenderInstruction,
  type KonvaShapePrimitive,
} from '../../../../features/konvaPreview';

const props = defineProps<{
  node: ShapeRenderNode;
  hideText?: boolean;
}>();

const groupConfig = computed(() => buildShapeGroupConfig(props.node));

const backdropConfig = computed(() => props.node.backdrop ? buildShapeBackdropConfig(props.node) : undefined);
const instruction = computed(() => buildShapeRenderInstruction(props.node));

const PRIMITIVE_TO_VUE_COMPONENT: Record<KonvaShapePrimitive, Component> = {
  rect: VRect,
  ellipse: VEllipse,
  line: VLine,
  path: VPath,
};

const primitiveComponent = computed(() => PRIMITIVE_TO_VUE_COMPONENT[instruction.value.primitive]);

const innerTextNode = computed<TextRenderNode>(() => buildInnerTextNode(props.node));
</script>
