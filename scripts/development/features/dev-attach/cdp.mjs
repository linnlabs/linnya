// 只有已发出、尚未收到回执的请求才可能随目标销毁而断开。发送前断连和本地主动关闭不属于此类。
export class CdpPeerDisconnectedError extends Error {}

export async function connectCdp(webSocketUrl, timeoutError = message => new Error(message)) {
  const socket = new WebSocket(webSocketUrl);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 0;
  let closedByClient = false;

  const opened = Promise.withResolvers();
  const timer = setTimeout(() => opened.reject(new Error('CDP 连接超时')), 5_000);
  socket.addEventListener('open', opened.resolve, { once: true });
  socket.addEventListener('error', () => opened.reject(new Error('CDP 连接失败')), { once: true });
  socket.addEventListener('close', () => {
    const CloseError = closedByClient ? Error : CdpPeerDisconnectedError;
    for (const call of pending.values()) {
      clearTimeout(call.timer);
      call.reject(new CloseError('CDP 连接已关闭'));
    }
    pending.clear();
  });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id === undefined) {
      for (const listener of listeners) listener(message);
      return;
    }
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(new Error(message.error.message));
    else call.resolve(message.result);
  });
  try {
    await opened.promise;
  } catch (error) {
    socket.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  return {
    get connected() { return socket.readyState === WebSocket.OPEN; },
    send(method, params = {}, timeoutMs = 10_000) {
      if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP 连接已关闭'));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(timeoutError(`${method} 超时`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      closedByClient = true;
      socket.close();
    },
  };
}

export async function findPage(port, origin) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
  const targets = await response.json();
  return targets.find(target => target.type === 'page' && target.webSocketDebuggerUrl &&
    URL.canParse(target.url) && new URL(target.url).origin === origin);
}
