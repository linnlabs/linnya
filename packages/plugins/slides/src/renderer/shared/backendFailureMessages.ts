import type { MessageCatalogContribution, MessageParams } from '@app/localization';
import {
  isSlidesBackendFailureMessageKey,
  SlidesIpcError,
  type SlidesBackendFailureMessageKey,
} from '@plugin/slides/shared/ipc';

export type SlidesLocalizationTranslate = (
  key: string,
  fallback: string,
  params?: MessageParams,
) => string;

export const SLIDES_BACKEND_FAILURE_FALLBACKS = {
  'slides.backendError.documentNotFound':
    '未找到该演示文稿，可能已被删除。请切换或打开其他文稿。',
  'slides.backendError.imageInvalidFormat':
    '图片格式不受支持或文件已损坏，请更换有效的 PNG、JPEG 或 WebP 图片。',
  'slides.backendError.imageTooLarge':
    '图片文件过大或分辨率超出限制，请缩小尺寸或压缩后再试。',
  'slides.backendError.imageStoreUnavailable':
    '图片存储当前不可用，请稍后重试；如果持续失败，请重启应用后再试。',
  'slides.backendError.presentationImageUnavailable':
    '文稿中有图片无法读取，请替换缺失的图片或让 AI 修复后再试。',
  'slides.backendError.copyDocumentChanged':
    '复制期间文稿已更新，请重新选择并复制。',
  'slides.backendError.copyUnsupportedTarget':
    '当前对象不支持独立复制，请改为复制所在幻灯片。',
  'slides.backendError.exportTargetUnwritable':
    '无法写入所选保存位置，请更换有写入权限的文件夹或文件名，或先关闭占用该文件的程序后重试。',
  'slides.backendError.exportDiskFull':
    '磁盘空间不足，无法保存导出文件。请释放磁盘空间或更换保存位置后重试。',
  'slides.backendError.exportResolutionTooLarge':
    '当前导出分辨率超出限制，请选择更低的分辨率后重试。',
  'slides.backendError.unresolvedDraft':
    '文稿存在未修复的草稿，请先由 AI 修复后再继续操作。',
  'slides.backendError.sourceSelectionStale':
    '文稿内容已更新，选中的元素位置已失效。请刷新文稿后重新选择再发送。',
} as const satisfies Readonly<Record<SlidesBackendFailureMessageKey, string>>;

const SLIDES_BACKEND_FAILURE_EN_US_MESSAGES = {
  'slides.backendError.documentNotFound':
    'This presentation could not be found. It may have been deleted. Switch to or open another presentation.',
  'slides.backendError.imageInvalidFormat':
    'This image format is unsupported or the file is damaged. Choose a valid PNG, JPEG, or WebP image.',
  'slides.backendError.imageTooLarge':
    'This image exceeds the file size or resolution limit. Resize or compress it, then try again.',
  'slides.backendError.imageStoreUnavailable':
    'Image storage is currently unavailable. Try again shortly, or restart the app if the failure persists.',
  'slides.backendError.presentationImageUnavailable':
    'An image in this presentation could not be read. Replace the missing image or ask AI to fix it, then try again.',
  'slides.backendError.copyDocumentChanged':
    'The presentation changed while copying. Select the objects and copy again.',
  'slides.backendError.copyUnsupportedTarget':
    'This object cannot be copied on its own. Duplicate the whole slide instead.',
  'slides.backendError.exportTargetUnwritable':
    'Could not write to the chosen save location. Choose a writable folder or file name, or close any app using the file and try again.',
  'slides.backendError.exportDiskFull':
    'Not enough disk space to save the exported file. Free up space or choose another location, then try again.',
  'slides.backendError.exportResolutionTooLarge':
    'The chosen export resolution exceeds the limit. Select a lower resolution and try again.',
  'slides.backendError.unresolvedDraft':
    'This presentation has an unresolved draft. Ask AI to fix it before continuing.',
  'slides.backendError.sourceSelectionStale':
    'The presentation has changed and the selected element is out of date. Refresh the presentation, select it again, and resend.',
} as const satisfies Readonly<Record<SlidesBackendFailureMessageKey, string>>;

export const SLIDES_BACKEND_FAILURE_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-backend-failure',
  catalogs: {
    'zh-CN': SLIDES_BACKEND_FAILURE_FALLBACKS,
    'en-US': SLIDES_BACKEND_FAILURE_EN_US_MESSAGES,
  },
};

export interface SlidesBackendFailureMessageRef {
  readonly key: SlidesBackendFailureMessageKey;
  readonly params?: MessageParams;
}

/** 只接纳属于 Slides 后台失败文案表的稳定键，避免未知键把未翻译原文带到界面。 */
export function readSlidesBackendFailureMessageRef(
  error: unknown,
): SlidesBackendFailureMessageRef | null {
  if (!(error instanceof SlidesIpcError) || !error.userMessage) return null;
  const { key, params } = error.userMessage;
  if (!isSlidesBackendFailureMessageKey(key)) return null;
  return params ? { key, params } : { key };
}

export function resolveSlidesBackendFailureMessageByKey(
  key: SlidesBackendFailureMessageKey,
  translate: SlidesLocalizationTranslate,
  params?: MessageParams,
): string {
  return translate(key, SLIDES_BACKEND_FAILURE_FALLBACKS[key], params);
}

export function resolveSlidesBackendFailureMessage(
  error: unknown,
  translate: SlidesLocalizationTranslate,
): string | null {
  const ref = readSlidesBackendFailureMessageRef(error);
  return ref
    ? resolveSlidesBackendFailureMessageByKey(ref.key, translate, ref.params)
    : null;
}
