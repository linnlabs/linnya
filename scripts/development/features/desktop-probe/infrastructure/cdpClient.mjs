import { CdpPeerDisconnectedError, connectCdp as openConnection } from '../../dev-attach/cdp.mjs';
export { findPage } from '../../dev-attach/cdp.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { ProbeError } from '../definitions/probeContract.mjs';

export async function waitFor(check, description, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  do {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (error instanceof ProbeError) throw error;
      lastError = error;
    }
    await sleep(50);
  } while (Date.now() < deadline);
  throw new ProbeError('TIMEOUT', `等待${description}超时${lastError ? `：${lastError.message}` : ''}`);
}

export function connectCdp(webSocketUrl) {
  return openConnection(webSocketUrl, message => new ProbeError('TIMEOUT', message));
}

export function unwrapCdpResult(response) {
  if (response.exceptionDetails) {
    throw new ProbeError('EVAL_ERROR', response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  }
  return response.result?.value;
}

export async function evaluate(cdp, expression, timeoutMs) {
  return unwrapCdpResult(await cdp.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true,
  }, timeoutMs));
}

export async function requestWindowClose(cdp, timeoutMs) {
  try {
    await evaluate(cdp, "window.electronAPI.windowAction('close')", timeoutMs);
  } catch (error) {
    // Main 收到 IPC 后可能先销毁页面。断连本身不能证明关窗成功，调用方仍须等待 Desktop 退出。
    if (!(error instanceof CdpPeerDisconnectedError)) throw error;
  }
}

// 导航和动画跨帧完成。先取远端句柄，避免 V8 在 CDP 等待期间回收唯一的 Promise。
export async function evaluatePromise(cdp, expression, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  const response = await cdp.send('Runtime.evaluate', { expression, awaitPromise: false }, timeoutMs);
  unwrapCdpResult(response);
  const promiseObjectId = response.result.objectId;
  try {
    return unwrapCdpResult(await cdp.send('Runtime.awaitPromise', {
      promiseObjectId, returnByValue: true,
    }, Math.max(1, deadline - Date.now())));
  } finally {
    await cdp.send('Runtime.releaseObject', { objectId: promiseObjectId });
  }
}
