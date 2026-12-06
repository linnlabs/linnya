import { defineStore } from 'pinia';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import {
  DEFAULT_READING_TYPOGRAPHY,
  type ReadingFont,
  type ReadingFontSize,
} from '../definitions/readingTypography';

/**
 * 阅读字号与字体：只是这台电脑上的视图偏好，所有 Markdown 文档一起生效；
 * 不写进文档、不进 Workspace，也不影响 Agent 读到的内容。
 */
export const useReadingTypographyStore = defineStore('editorReadingTypography', {
  state: () => ({
    fontSize: DEFAULT_READING_TYPOGRAPHY.fontSize,
    font: DEFAULT_READING_TYPOGRAPHY.font,
  }),

  actions: {
    setFontSize(fontSize: ReadingFontSize) {
      this.fontSize = fontSize;
    },

    setFont(font: ReadingFont) {
      this.font = font;
    },

    reset() {
      this.fontSize = DEFAULT_READING_TYPOGRAPHY.fontSize;
      this.font = DEFAULT_READING_TYPOGRAPHY.font;
    },
  },

  persist: {
    key: 'editor-reading-typography',
    storage: getRendererPersistStorage(),
    pick: ['fontSize', 'font'],
  },
});
