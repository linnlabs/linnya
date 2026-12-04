// 这段函数在主文档的独立 Chromium world 中运行。它的依赖必须全部可随函数一起注入。
export function observeDocument(early = false) {
  if (window !== window.top || globalThis.__stopLinnyaRecording) return;
  const origin = performance.timeOrigin;
  let pending = early ? [] : null;
  const send = (stream, row) => {
    const data = JSON.stringify({ stream, origin, ...row });
    if (pending) pending.push(data);
    else globalThis.__linnyaRecord(data);
  };
  if (early)
    globalThis.__adoptLinnyaRecording = () => {
      for (const data of pending) globalThis.__linnyaRecord(data);
      pending = null;
      delete globalThis.__adoptLinnyaRecording;
    };
  const viewport = () => ({
    width: innerWidth,
    height: innerHeight,
    deviceScale: devicePixelRatio,
    visibility: document.visibilityState,
    zoom: visualViewport?.scale ?? 1,
  });
  send('document', { at: performance.now(), viewport: viewport() });
  const clean = new AbortController();
  document.addEventListener(
    'visibilitychange',
    () => send('visibility', { at: performance.now(), state: document.visibilityState }),
    { signal: clean.signal }
  );
  const options = { capture: true, passive: true, signal: clean.signal };
  const listen = (name, handle) =>
    window.addEventListener(
      name,
      event => {
        if (event.isTrusted) handle(event);
      },
      options
    );
  const point = e => ({ x: e.clientX, y: e.clientY });
  function target(e) {
    const raw = e.composedPath().find(el => el instanceof Element);
    if (!raw) return {};
    const el =
      raw.closest('button,a,input,select,textarea,[role],[contenteditable],canvas,[data-testid]') ??
      raw;
    const tag = el.localName;
    const role = el.getAttribute('role') ?? tag;
    // 控件文字只取按钮等操作入口，正文、输入框值和可编辑内容不会变成定位词。
    const editable = el.closest('input,textarea,[contenteditable]:not([contenteditable="false"])');
    const label = el.getAttribute('aria-label');
    const text =
      !editable && (tag === 'button' || ['button', 'menuitem', 'tab'].includes(role))
        ? el.textContent?.trim().slice(0, 80)
        : undefined;
    const name = label?.slice(0, 80) || text;
    const testId = el.getAttribute('data-testid');
    let selector;
    if (el.id) selector = `#${CSS.escape(el.id)}`;
    else if (testId) selector = `[data-testid=${CSS.escape(testId)}]`;
    else if (label) selector = `[aria-label=${CSS.escape(label)}]`;
    else if (text) selector = `text=${text}`;
    const result = { role, name, selector };
    if (tag === 'canvas' && 'clientX' in e) {
      const r = el.getBoundingClientRect();
      result.canvas = {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
        width: r.width,
        height: r.height,
        bitmapWidth: el.width,
        bitmapHeight: el.height,
        viewport: viewport(),
      };
    }
    return result;
  }
  function action(kind, e, fields) {
    send('action', { kind, at: e.timeStamp, end: e.timeStamp, ...fields });
  }
  for (const name of ['click', 'dblclick'])
    listen(name, e => action(name, e, { ...point(e), button: e.button, target: target(e) }));
  const drags = new Map();
  listen('pointerdown', e =>
    drags.set(e.pointerId, {
      at: e.timeStamp,
      from: point(e),
      target: target(e),
      button: e.button,
      path: [],
    })
  );
  listen('pointermove', e => {
    const g = drags.get(e.pointerId);
    if (g && (!g.path.length || e.timeStamp - g.path.at(-1).at >= 32))
      g.path.push({ at: e.timeStamp, ...point(e) });
  });
  for (const name of ['pointerup', 'pointercancel'])
    listen(name, e => {
      const g = drags.get(e.pointerId);
      drags.delete(e.pointerId);
      if (g && (g.path.length || Math.hypot(e.clientX - g.from.x, e.clientY - g.from.y) > 2))
        action('drag', e, {
          ...g,
          to: point(e),
          endTarget: target(e),
          cancelled: name === 'pointercancel',
        });
    });
  listen('wheel', e =>
    action('scroll', e, {
      ...point(e),
      target: target(e),
      dx: e.deltaX,
      dy: e.deltaY,
      mode: e.deltaMode,
    })
  );
  const operationKeys = new Set([
    'Enter',
    'Escape',
    'Tab',
    'Backspace',
    'Delete',
    'Insert',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'ContextMenu',
  ]);
  listen('keydown', e => {
    // 字符长度不能区分功能键与 emoji / 组合文字。只写已知操作名和快捷键的物理键位。
    const named = operationKeys.has(e.key) || /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(e.key);
    const shortcut =
      (e.metaKey || e.ctrlKey) &&
      !e.getModifierState('AltGraph') &&
      /^(Key[A-Z]|Digit[0-9]|Space|Comma|Period|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote)$/.test(
        e.code
      );
    if (!named && !shortcut) return;
    action('key', e, {
      key: named ? e.key : e.code.replace(/^(Key|Digit)/, ''),
      meta: e.metaKey,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
      target: target(e),
    });
  });
  listen('input', e =>
    action('input', e, {
      inputType: e.inputType,
      length: e.target?.type === 'password' ? undefined : e.data?.length,
      target: target(e),
    })
  );
  const observers = [];
  for (const type of ['event', 'long-animation-frame']) {
    function take(entries) {
      for (const item of entries)
        send('timing', {
          kind: type,
          at: item.startTime,
          duration: item.duration,
          name: item.name,
          interactionId: item.interactionId,
          blockingDuration: item.blockingDuration,
          scripts: item.scripts?.map(s => ({
            source: s.sourceURL,
            name: s.sourceFunctionName,
            duration: s.duration,
          })),
        });
    }
    const observer = new PerformanceObserver(list => take(list.getEntries()));
    observer.observe(type === 'event' ? { type, durationThreshold: 16 } : { type });
    observers.push({ observer, take });
  }
  globalThis.__stopLinnyaRecording = () => {
    clean.abort();
    for (const { observer, take } of observers) {
      take(observer.takeRecords());
      observer.disconnect();
    }
    delete globalThis.__adoptLinnyaRecording;
    delete globalThis.__stopLinnyaRecording;
  };
  window.addEventListener('pagehide', () => globalThis.__stopLinnyaRecording?.(), {
    once: true,
    signal: clean.signal,
  });
}
