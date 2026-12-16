// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import {
  clearLocalizationRegistryForTest,
  registerMessageCatalogs,
  useLocalizationStore,
  type LinnyaLocale,
} from '@app/localization';
import { EDITOR_MESSAGE_CATALOG } from '../../../../definitions/editorMessageCatalog';
import NotesTab from './NotesTab.vue';
import SummaryTab from './SummaryTab.vue';

vi.mock('../../repository/audioRepository', () => ({
  audioBlockRepository: {
    loadCompleteContent: vi.fn(),
    saveNote: vi.fn(),
    saveTranscript: vi.fn(),
    saveSummary: vi.fn(),
  },
}));

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36';
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(
  window.navigator,
  'userAgent',
);

let dispose: (() => void) | undefined;

function setUserAgent(userAgent: string): void {
  Object.defineProperty(window.navigator, 'userAgent', {
    configurable: true,
    value: userAgent,
  });
}

function mountTab(
  component: typeof NotesTab | typeof SummaryTab,
  locale: LinnyaLocale,
): HTMLDivElement {
  registerMessageCatalogs(EDITOR_MESSAGE_CATALOG);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const pinia = createPinia();
  const app = createApp({
    render: () => h(component, { blockId: 'audio-block-tooltip-test' }),
  });
  app.use(pinia);
  useLocalizationStore(pinia).setCurrentLocale(locale);
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return host;
}

afterEach(() => {
  dispose?.();
  dispose = undefined;
  clearLocalizationRegistryForTest();
  if (originalUserAgentDescriptor) {
    Object.defineProperty(window.navigator, 'userAgent', originalUserAgentDescriptor);
  }
});

describe('AudioBlock NotesTab & SummaryTab shortcut tooltips', () => {
  it.each([
    ['NotesTab', NotesTab, MAC_UA, 'zh-CN', '加粗 (⌘B)', '斜体 (⌘I)'],
    ['NotesTab', NotesTab, WINDOWS_UA, 'zh-CN', '加粗 (Ctrl+B)', '斜体 (Ctrl+I)'],
    ['NotesTab', NotesTab, MAC_UA, 'en-US', 'Bold (⌘B)', 'Italic (⌘I)'],
    ['NotesTab', NotesTab, WINDOWS_UA, 'en-US', 'Bold (Ctrl+B)', 'Italic (Ctrl+I)'],
    ['SummaryTab', SummaryTab, MAC_UA, 'zh-CN', '加粗 (⌘B)', '斜体 (⌘I)'],
    ['SummaryTab', SummaryTab, WINDOWS_UA, 'zh-CN', '加粗 (Ctrl+B)', '斜体 (Ctrl+I)'],
    ['SummaryTab', SummaryTab, MAC_UA, 'en-US', 'Bold (⌘B)', 'Italic (⌘I)'],
    ['SummaryTab', SummaryTab, WINDOWS_UA, 'en-US', 'Bold (Ctrl+B)', 'Italic (Ctrl+I)'],
  ] as const)(
    '%s renders platform-aware bold/italic tooltips (%s, %s)',
    async (_name, component, userAgent, locale, expectedBold, expectedItalic) => {
      setUserAgent(userAgent);
      const host = mountTab(component, locale);
      await nextTick();

      const buttons = Array.from(host.querySelectorAll('.toolbar-buttons button'));
      const boldButton = buttons[1];
      const italicButton = buttons[2];

      expect(boldButton?.getAttribute('data-linnya-tooltip')).toBe(expectedBold);
      expect(boldButton?.getAttribute('aria-label')).toBe(expectedBold);
      expect(italicButton?.getAttribute('data-linnya-tooltip')).toBe(expectedItalic);
      expect(italicButton?.getAttribute('aria-label')).toBe(expectedItalic);
    },
  );
});
