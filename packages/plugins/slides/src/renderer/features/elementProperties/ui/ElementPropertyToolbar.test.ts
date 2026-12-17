// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia } from 'pinia';
import { createApp, h, nextTick, ref, type Ref } from 'vue';
import {
  clearLocalizationRegistryForTest,
  registerMessageCatalogs,
  useLocalizationStore,
} from '@app/localization';
import type { SlidesTextSelectionStyle } from '@plugin/slides/shared/authoringEditing';
import type { ManualEditableTarget } from '../../manualEditing/selection';
import { ELEMENT_PROPERTY_MESSAGE_CATALOG } from '../definitions/elementPropertyMessageCatalog';
import type { ElementPropertyAnchor } from '../definitions/elementPropertyToolbar';
import type { SlidePageSize } from '../functions/readTextPageOverflow';
import ElementPropertyToolbar from './ElementPropertyToolbar.vue';

const PAGE_SIZE: SlidePageSize = { width: 13.333, height: 7.5 };
const ANCHOR: ElementPropertyAnchor = {
  selection: { left: 100, top: 120, width: 320, height: 180 },
  viewport: { width: 960, height: 640 },
};

const mountedApps: Array<() => void> = [];

function createTarget(
  bounds: ManualEditableTarget['bounds'],
  targetKind: ManualEditableTarget['targetKind'] = 'text',
): ManualEditableTarget {
  return {
    elementId: `authoring-slide-${targetKind}`,
    nodeKind: targetKind === 'image' ? 'image' : targetKind === 'text' ? 'text' : 'shape',
    targetKind,
    capabilities: targetKind === 'text'
      ? ['translate', 'set_text_content', 'set_text_style', 'delete']
      : ['translate', 'delete'],
    authoringRef: { slideKey: 'slide-1', editKey: targetKind },
    authoringAncestorRefs: [],
    bounds,
    polygon: [
      { x: bounds.x, y: bounds.y },
      { x: bounds.x + bounds.w, y: bounds.y },
      { x: bounds.x + bounds.w, y: bounds.y + bounds.h },
      { x: bounds.x, y: bounds.y + bounds.h },
    ],
    translationElementIds: [`authoring-slide-${targetKind}`],
    ...(targetKind === 'text'
      ? {
          textEditing: {
            elementId: `authoring-slide-${targetKind}`,
            targetKind: 'text',
            authoringRef: { slideKey: 'slide-1', editKey: targetKind },
            content: 'Sample paragraph',
            origin: { x: bounds.x, y: bounds.y },
            width: bounds.w,
            height: bounds.h,
            rotation: 0,
            padding: { top: 0.05, bottom: 0.05, left: 0.1, right: 0.1 },
            verticalOffset: 0,
            fontFamily: 'Arial',
            fontSizePt: 14,
            appliedFontScale: 1,
            fontWeight: 'normal',
            fontStyle: 'normal',
            color: '#111827',
            textAlign: 'left',
            lineHeight: 1.2,
            opacity: 1,
          },
        }
      : {}),
  };
}

function mountToolbar(options: {
  target: Ref<ManualEditableTarget>;
  pageSize?: Ref<SlidePageSize | null>;
  selectionCount?: Ref<number>;
  textSelection?: Ref<SlidesTextSelectionStyle | undefined>;
}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const pinia = createPinia();
  const app = createApp({
    render: () => h(ElementPropertyToolbar, {
      target: options.target.value,
      anchor: ANCHOR,
      pageSize: options.pageSize?.value ?? PAGE_SIZE,
      selectionCount: options.selectionCount?.value ?? 1,
      textSelection: options.textSelection?.value,
      ai: true,
    }),
  });
  app.use(pinia);
  app.mount(host);
  mountedApps.push(() => {
    app.unmount();
    host.remove();
  });
  return { host, pinia };
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  clearLocalizationRegistryForTest();
  registerMessageCatalogs(ELEMENT_PROPERTY_MESSAGE_CATALOG);
});

afterEach(() => {
  mountedApps.splice(0).forEach(unmount => unmount());
  document.body.innerHTML = '';
  clearLocalizationRegistryForTest();
  vi.unstubAllGlobals();
});

describe('ElementPropertyToolbar page overflow notice', () => {
  it('单选文字框超出页面时在删除按钮左侧显示可读且不抢焦点的提示，改回页面内后消失', async () => {
    const canvasFocusHost = document.createElement('button');
    canvasFocusHost.type = 'button';
    document.body.appendChild(canvasFocusHost);
    canvasFocusHost.focus();

    const target = ref(createTarget({ x: 1, y: 1.5, w: 5, h: 8.3 }, 'text'));
    const { host, pinia } = mountToolbar({ target });
    await nextTick();

    const notice = host.querySelector<HTMLElement>('[data-property="page-overflow"]');
    const deleteButton = host.querySelector<HTMLButtonElement>('[data-property="delete"]');
    expect(notice).not.toBeNull();
    expect(deleteButton).not.toBeNull();
    if (!notice || !deleteButton) throw new Error('Expected overflow notice and delete button to be mounted');
    expect(notice.tagName).not.toBe('BUTTON');
    expect(notice.getAttribute('role')).toBe('note');
    expect(notice.textContent?.trim()).toBe('超出页面底部 2.3 英寸');
    expect(notice.getAttribute('title')).toBe('超出页面底部 2.3 英寸');
    expect(notice.compareDocumentPosition(deleteButton) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(document.activeElement).toBe(canvasFocusHost);

    // 切换英文环境，验证消息目录生效。
    useLocalizationStore(pinia).setCurrentLocale('en-US');
    await nextTick();
    expect(host.querySelector('[data-property="page-overflow"]')?.textContent?.trim())
      .toBe('Overflows slide bottom by 2.3 in');

    // 模拟拖动或改小字号回到页面内后，提示立即消失。
    target.value = createTarget({ x: 1, y: 1.5, w: 5, h: 5.5 }, 'text');
    await nextTick();
    expect(host.querySelector('[data-property="page-overflow"]')).toBeNull();
  });

  it('图片、多选和正在编辑文字时的选区工具条不显示页面溢出提示', async () => {
    const target = ref(createTarget({ x: 1, y: 1.5, w: 5, h: 8.3 }, 'image'));
    const selectionCount = ref(1);
    const textSelection = ref<SlidesTextSelectionStyle | undefined>(undefined);
    const { host } = mountToolbar({ target, selectionCount, textSelection });
    await nextTick();
    expect(host.querySelector('[data-property="page-overflow"]')).toBeNull();

    target.value = createTarget({ x: 1, y: 1.5, w: 5, h: 8.3 }, 'text');
    selectionCount.value = 2;
    await nextTick();
    expect(host.querySelector('[data-property="page-overflow"]')).toBeNull();

    selectionCount.value = 1;
    textSelection.value = { fontSizePt: 14, color: '#111827', bold: false, italic: false, underline: false };
    await nextTick();
    expect(host.querySelector('[data-property="page-overflow"]')).toBeNull();
  });
});
