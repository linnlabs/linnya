<!-- 在沙箱里运行一段 HTML 或 SVG 代码，可以放大看。挂载即运行，卸载即停止；是否运行由使用方在用户点击后决定。 -->
<template>
  <div class="linnya-ui-code-preview">
    <!-- 不给 allow-same-origin：代码在独立来源里运行，读不到应用页面、存储和应用能力。 -->
    <iframe v-if="!enlarged" class="linnya-ui-code-preview__frame" :title="title" :srcdoc="source" sandbox="allow-scripts" />
    <div v-else class="linnya-ui-code-preview__frame" />
    <div class="linnya-ui-code-preview__footer">
      <span class="linnya-ui-code-preview__notice">
        {{ offline ? sharedComponentMessage('shared.codePreview.offline') : '' }}
      </span>
      <IconButton :label="sharedComponentMessage('shared.codePreview.enlarge')" @click="enlarged = true"><FullscreenIcon /></IconButton>
    </div>
    <Modal
      :is-visible="enlarged" :title="title"
      width="92vw" max-width="1440px" height="88vh" scroll-mode="internal"
      @close="enlarged = false"
    >
      <iframe class="linnya-ui-code-preview__frame linnya-ui-code-preview__frame--enlarged" :title="title" :srcdoc="source" sandbox="allow-scripts" />
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { FullscreenIcon } from '../../../icons';
import { useSharedComponentLocalization } from '../../../localization';
import IconButton from '../../actions/ui/IconButton.vue';
import { Modal } from '../../overlays';
import { buildCodePreviewDocument, referencesNetwork } from '../functions/codePreviewDocument';

const props = defineProps<{ readonly code: string }>();
const { sharedComponentMessage } = useSharedComponentLocalization();
const enlarged = ref(false);
const title = computed(() => sharedComponentMessage('shared.codePreview.title'));
const source = computed(() => buildCodePreviewDocument(props.code));
const offline = computed(() => referencesNetwork(props.code));
</script>
