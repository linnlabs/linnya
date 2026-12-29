import type { DocumentVersionDiffCapability } from '@plugin/backend/documentVersionDiff';
import { isPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import {
  CANVAS_DOCUMENT_TYPE,
  CANVAS_FILE_EXTENSION,
  CANVAS_PLUGIN_ID,
} from '../../shared/definitions/pluginMeta';

/** 文件类型枚举也会查询启停状态，不能让这次查询加载文档读写实现。 */
export const canvasDocumentIdentity = {
  docType: CANVAS_DOCUMENT_TYPE,
  displayName: '画布',
  fileExtension: CANVAS_FILE_EXTENSION,
  isEnabled: () => isPluginRuntimeEnabled(CANVAS_PLUGIN_ID),
};

export const CANVAS_DIFF_MODES: DocumentVersionDiffCapability['supportedModes'] = [
  'normalized',
  'raw',
];
