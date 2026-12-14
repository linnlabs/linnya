import type { WebPageAccessBarrier } from '../../definitions/webDocument';
import {
  BARRIER_MIN_MAIN_TEXT,
  CAPTCHA_BADGE_SELECTOR,
  CAPTCHA_SELECTOR,
  PASSWORD_SELECTOR,
  READABLE_CHROME_SELECTOR,
  READABLE_MAIN_SELECTOR,
} from '../render-capture/definitions/renderCaptureContract';
import { isExplicitlyHidden } from './prepareReadableDocument';

/** 静态 HTML 没有视口。浮层是否挡住正文由浏览器判断，不能借用整页字数或角标推断。 */
export function detectStaticAccessBarrier(document: Document): WebPageAccessBarrier | undefined {
  const controls = document.querySelectorAll(`${CAPTCHA_SELECTOR}, ${PASSWORD_SELECTOR}`);
  if (!controls.length) return undefined;

  const hasMain = document.querySelector(READABLE_MAIN_SELECTOR) !== null;
  function inMain(element: Element): boolean {
    if (element.closest(READABLE_CHROME_SELECTOR) || isExplicitlyHidden(element)) return false;
    // 文章自身的 header 可以是标题，页面顶栏才属于外围。
    return element.closest(READABLE_MAIN_SELECTOR) !== null || (!hasMain && !element.closest('header, [role="banner"]'));
  }

  let barrier: WebPageAccessBarrier | undefined;
  for (const control of controls) {
    if (control.closest(CAPTCHA_BADGE_SELECTOR) || !inMain(control)) continue;
    if (control.matches(CAPTCHA_SELECTOR)) {
      barrier = 'captcha';
      break;
    }
    barrier = 'login_required';
  }
  if (!barrier) return undefined;

  // 与浏览器一样逐个可见文本节点计数，嵌套 article/main 只算一次。达到阈值即可停止。
  const walker = document.createTreeWalker(document.body, 4 /* NodeFilter.SHOW_TEXT */);
  let length = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest('script, style, noscript, template, svg, object, embed') || !inMain(parent)) continue;
    length += (node.textContent ?? '').replace(/\s+/g, ' ').trim().length;
    if (length >= BARRIER_MIN_MAIN_TEXT) return undefined;
  }
  return barrier;
}
