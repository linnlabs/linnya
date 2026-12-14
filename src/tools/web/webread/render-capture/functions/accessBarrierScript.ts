import { BARRIER_MIN_MAIN_TEXT, CAPTCHA_BADGE_SELECTOR, CAPTCHA_SELECTOR, PASSWORD_SELECTOR } from '../definitions/renderCaptureContract';

/** 滚动探针与最终采集必须对同一个可见遮罩作出相同判断。 */
export const ACCESS_BARRIER_SCRIPT = `
  var CAPTCHA_SELECTOR = ${JSON.stringify(CAPTCHA_SELECTOR)};
  var CAPTCHA_BADGE_SELECTOR = ${JSON.stringify(CAPTCHA_BADGE_SELECTOR)};
  var PASSWORD_SELECTOR = ${JSON.stringify(PASSWORD_SELECTOR)};
  var BARRIER_MIN_MAIN_TEXT = ${BARRIER_MIN_MAIN_TEXT};
  var LOGIN_GATE_RE = /(?:登录(?:后?(?:查看|阅读|继续|解锁))|请先登录|立即登录|扫码登录|账号登录|sign\\s+in\\s+to\\s+(?:continue|read|view)|log\\s+in\\s+to\\s+(?:continue|read|view)|create\\s+an?\\s+account\\s+to\\s+continue)/i;

  function hasLayoutEngine(doc) {
    try {
      return Boolean(doc && doc.documentElement && doc.documentElement.getBoundingClientRect
        && doc.documentElement.getBoundingClientRect().width > 0);
    } catch (_) {
      return false;
    }
  }

  function isVisiblyRendered(el, doc) {
    if (!el || el.nodeType !== 1) return false;
    for (var p = el; p && p.nodeType === 1; p = p.parentElement) {
      if (isElementSelfHidden(p)) return false;
      var st = safeStyle(p);
      if (st && st.opacity !== '' && Number.parseFloat(st.opacity) <= 0.05) return false;
    }
    if (hasLayoutEngine(doc) && el.getBoundingClientRect) {
      var rect = el.getBoundingClientRect();
      var stSelf = safeStyle(el);
      if ((!stSelf || stSelf.display !== 'contents')
        && rect.width <= 0 && rect.height <= 0
        && (!el.getClientRects || el.getClientRects().length === 0)) {
        return false;
      }
    }
    return true;
  }

  // 浮层 = 对话框，或被判为页面外围的 fixed/sticky 元素；固定表头、应用容器这类定位正文不算。
  function isOverlayElement(el, doc) {
    if (!el || el.nodeType !== 1) return false;
    if (el.matches && el.matches('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return true;
    return isFloatingChrome(el, doc);
  }

  function findVisibleOverlayAncestor(el, doc) {
    var overlay = null;
    for (var p = el; p && p.nodeType === 1 && p !== doc.body && p !== doc.documentElement; p = p.parentElement) {
      if (isOverlayElement(p, doc) && isVisiblyRendered(p, doc)) overlay = p;
    }
    return overlay;
  }

  /**
   * 视口是否被浮层挡住：在 3×3 个采样点上做命中测试，多数点落在浮层（含遮罩背景）上才算。
   * 角落的登录提示卡、底部提示条、侧栏吸顶卡片都不挡正文，页面仍然可读，不能据此判成访问屏障。
   * 没有排版引擎（单元测试的 DOM）时无法命中测试，按“挡住”处理，交给调用方的其余条件判断。
   */
  function viewportHits(doc) {
    var win = doc.defaultView;
    if (!hasLayoutEngine(doc) || !win || typeof doc.elementFromPoint !== 'function') return [];
    var fractions = [0.2, 0.5, 0.8];
    var hits = [];
    for (var x of fractions) for (var y of fractions) hits.push(doc.elementFromPoint(win.innerWidth * x, win.innerHeight * y));
    return hits;
  }

  function isViewportObscured(doc, overlay) {
    var hits = viewportHits(doc);
    return hits.length === 0 || hits.filter(function (hit) { return hit && overlay.contains(hit); }).length >= 5;
  }

  function foregroundFrameBarrier(doc) {
    if (!doc.querySelector('iframe')) return null;
    var hits = viewportHits(doc);
    for (var frame of new Set(hits)) {
      if (!frame || frame.tagName !== 'IFRAME' || hits.filter(function (hit) { return hit === frame; }).length < 5) continue;
      // 先于浮层剪枝检查实际挡住父页面的框；不可访问的子文档不参与正文采集。
      var child = frame.contentDocument;
      if (child && child.body) return detectAccessBarrier(child, measureDocMainText(child, 0));
    }
    return null;
  }

  // 第一步：在移除任何浮层之前先识别可见人机验证与登录遮罩，防止露出截断壳。
  // 判成屏障的前提是访问者确实读不到正文：浮层挡住了视口，或页面主区本身没有多少文字。
  function detectAccessBarrier(doc, mainTextLen, keptBody) {
    if (!doc || !doc.body) return null;
    var layoutActive = hasLayoutEngine(doc);
    var contentThin = mainTextLen < BARRIER_MIN_MAIN_TEXT;
    var hasMain = doc.querySelector(MAIN_SELECTOR) !== null;
    var overlayKind = keptBody ? 'login_overlay_after_scroll' : 'login_required';
    function blockingRegion(control) {
      if (!isVisiblyRendered(control, doc)) return false;
      // 角落卡片不能借用其他浮层的遮挡面积，短通知也必须做同样的命中测试。
      var overlay = findVisibleOverlayAncestor(control, doc);
      if (overlay) return isViewportObscured(doc, overlay) ? 'overlay' : null;
      return contentThin && !isElementInChrome(control, doc) && (!hasMain || control.closest(MAIN_SELECTOR)) ? 'main' : null;
    }
    for (var cap of doc.querySelectorAll(CAPTCHA_SELECTOR)) {
      if (!cap.closest(CAPTCHA_BADGE_SELECTOR) && blockingRegion(cap)) return 'captcha';
    }
    for (var pw of doc.querySelectorAll(PASSWORD_SELECTOR)) {
      var region = blockingRegion(pw);
      if (region) return region === 'overlay' ? overlayKind : 'login_required';
    }
    var overlayCandidates = doc.querySelectorAll
      ? doc.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], div, section, aside, form')
      : [];
    for (var i = 0; i < overlayCandidates.length; i += 1) {
      var el = overlayCandidates[i];
      if (!isOverlayElement(el, doc) || !isVisiblyRendered(el, doc)) continue;
      if (layoutActive && el.getBoundingClientRect) {
        var r = el.getBoundingClientRect();
        var isDialog = el.matches && el.matches('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
        if (!isDialog && (r.width < 200 || r.height < 120)) continue;
      }
      var overlayText = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (overlayText && overlayText.length <= 2000 && LOGIN_GATE_RE.test(overlayText) && isViewportObscured(doc, el)) {
        return overlayKind;
      }
    }
    return null;
  }
`;
