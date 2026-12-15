import type {
  DocumentActionMenuContribution,
  DocumentActionMenuOptionValue,
} from '@plugin/renderer/pluginContribution';
import { SLIDES_ACTIVE_DOCUMENT_TYPE } from '@plugin/slides/shared/pluginMeta';
import {
  buildPresentationExportMenuOptions,
  resolvePresentationExportMenuFormat,
} from './functions/presentationExportOptions';
import { PRESENTATION_EXPORT_FALLBACKS } from './definitions/presentationExportMessages';
import { usePresentationExportMessages } from './ui/usePresentationExportMessages';
import { usePresentationExportStore } from './store/presentationExportStore';
import { useSlidesStore } from '../documentRuntime';

export const slidesDocumentActionMenu: DocumentActionMenuContribution = {
  activeDocumentType: SLIDES_ACTIVE_DOCUMENT_TYPE,
  // 贡献合同这两项只接受纯字符串且 Host 当前不读取；菜单项文字在 getOptions 里按界面语言取。
  tooltip: PRESENTATION_EXPORT_FALLBACKS['slides.export.menu.tooltip'],
  ariaLabel: PRESENTATION_EXPORT_FALLBACKS['slides.export.menu.ariaLabel'],
  isAvailable: () => Boolean(useSlidesStore().currentDeckId),
  getOptions: () => buildPresentationExportMenuOptions(usePresentationExportMessages()),
  select(value: DocumentActionMenuOptionValue) {
    const format = resolvePresentationExportMenuFormat(value);
    if (format) {
      usePresentationExportStore().open(format);
    }
  },
};
