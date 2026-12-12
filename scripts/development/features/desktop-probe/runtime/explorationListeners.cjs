'use strict';

const { contextBridge } = require('electron');

contextBridge.executeInMainWorld({
  func: () => {
    // 同一监听保持引用和函数形参个数，避免更新时重复绑定或改变 Vue 过渡回调的完成语义。
    const handlers = new WeakMap();
    window.__linnyaProbeListener = (listener, id, event) => {
      if (typeof listener !== 'function') return listener;
      let bindings = handlers.get(listener);
      if (!bindings) {
        bindings = new Map();
        handlers.set(listener, bindings);
      }
      const key = JSON.stringify([id, event]);
      if (!bindings.has(key)) {
        bindings.set(key, new Proxy(listener, {
          apply(target, receiver, args) {
            window.__linnyaProbeEvents?.add(key);
            return Reflect.apply(target, receiver, args);
          },
        }));
      }
      return bindings.get(key);
    };
  },
});
