// 文件列（只记本机文件在哪，不复制文件）。表格页提供运行时，网格、详情、卡片只通过这里的出口使用。
export { default as FileLinksCell } from './ui/FileLinksCell.vue';
export { default as FileLinksEditor } from './ui/FileLinksEditor.vue';
export { default as FileLinksOverlays } from './ui/FileLinksOverlays.vue';
export { useFileLinks, FILE_LINK_PENDING_BANNER_MIN } from './orchestration/useFileLinks';
export { useFileLinksRuntime } from './orchestration/useFileLinkItems';
export { fileLinksRuntimeKey, type FileLinkPendingBanner, type FileLinksRuntime } from './definitions/fileLinks';
export { FILE_LINK_MESSAGES_EN, FILE_LINK_MESSAGES_ZH } from './definitions/fileLinkMessages';
export { createFileLinkText, currentFileManagerPlatform } from './functions/fileLinkText';
export { fileTransferSource } from './functions/fileLinkTransfer';
export { buildFilesValue, parseFilesValue } from './functions/fileLinkValue';
