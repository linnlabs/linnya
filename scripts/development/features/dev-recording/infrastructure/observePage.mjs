import { observeDocument } from '../../../../../src/electron-main/development/recording-observer/observeDocument.mjs';

export async function observePage(cdp, accept, early = false) {
  const worldName = 'linnya-dev-recording';
  const name = '__linnyaRecord';
  const contexts = new Set();
  const candidates = new Set();
  const off = cdp.onEvent(({ method, params }) => {
    if (early && method === 'Runtime.executionContextCreated' && !params.context.auxData?.isDefault)
      candidates.add(params.context.id);
    if (method === 'Runtime.executionContextCreated' && params.context.name === worldName)
      contexts.add(params.context.id);
    if (method === 'Runtime.executionContextDestroyed') contexts.delete(params.executionContextId);
    if (method === 'Runtime.executionContextsCleared') contexts.clear();
    if (
      method === 'Runtime.bindingCalled' &&
      params.name === name &&
      contexts.has(params.executionContextId)
    )
      accept(JSON.parse(params.payload));
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Runtime.addBinding', { name, executionContextName: worldName });
  // 重载后的文档继续由 CDP 自动注入。当前文档先接管按键时已在采集的那个 world，保住首次输入。
  const source = `(${observeDocument})()`;
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source,
    worldName,
    runImmediately: !early,
  });
  if (early) {
    let adopted = false;
    for (const contextId of candidates) {
      const check = await cdp.send('Runtime.evaluate', {
        contextId,
        expression: "typeof globalThis.__adoptLinnyaRecording === 'function'",
      });
      if (!check.result.value) continue;
      contexts.add(contextId);
      await cdp.send('Runtime.addBinding', { name, executionContextId: contextId });
      const adoption = await cdp.send('Runtime.evaluate', {
        contextId,
        expression: 'globalThis.__adoptLinnyaRecording()',
      });
      if (adoption.exceptionDetails) throw Error('首批动作移交失败');
      adopted = true;
      break;
    }
    if (!adopted) {
      // 快捷键后立即导航，旧文档可能已消失；新文档仍须采集，并以实际观察时刻标出开头缺口。
      const { frameTree } = await cdp.send('Page.getFrameTree');
      const { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
        frameId: frameTree.frame.id,
        worldName,
      });
      await cdp.send('Runtime.evaluate', { contextId: executionContextId, expression: source });
    }
  }
  return async disconnected => {
    try {
      if (disconnected) return;
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      for (const contextId of contexts)
        await cdp.send('Runtime.evaluate', {
          contextId,
          expression: 'globalThis.__stopLinnyaRecording?.()',
        });
      await cdp.send('Runtime.removeBinding', { name });
    } finally {
      off();
    }
  };
}
