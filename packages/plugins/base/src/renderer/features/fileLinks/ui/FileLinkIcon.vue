<script setup lang="ts">
// 文件类型只换平台图标库里现成的几种；没有专门图标的（表格、视频、Keynote 等）都用通用文档图标。
import {
  DocumentDocxIcon,
  DocumentIcon,
  DocumentPdfIcon,
  DocumentTxtIcon,
  FolderIcon,
  ImageIcon,
} from '@linnya/renderer-ui/icons';
import type { FileLinkIconKind } from '../definitions/fileLinks';

defineProps<{ kind: FileLinkIconKind }>();
</script>

<template>
  <FolderIcon v-if="kind === 'folder'" aria-hidden="true" />
  <DocumentPdfIcon v-else-if="kind === 'pdf'" aria-hidden="true" />
  <DocumentDocxIcon v-else-if="kind === 'docx'" aria-hidden="true" />
  <DocumentTxtIcon v-else-if="kind === 'txt'" aria-hidden="true" />
  <ImageIcon v-else-if="kind === 'image'" aria-hidden="true" />
  <DocumentIcon v-else aria-hidden="true" />
</template>
