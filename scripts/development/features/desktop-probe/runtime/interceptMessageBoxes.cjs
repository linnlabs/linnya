'use strict';

const { randomUUID } = require('node:crypto');

module.exports = function interceptMessageBoxes(dialog, record, mode) {
  const pending = new Map();

  dialog.showMessageBox = (...args) => {
    const options = args.at(-1);
    const parent = args.length === 2 ? args[0] : null;
    const id = randomUUID();
    const { type = 'none', title = '', message, detail, defaultId, signal, checkboxChecked = false } = options;
    const buttons = options.buttons?.length ? options.buttons : ['OK'];
    const cancelId = options.cancelId ?? Math.max(0, buttons.findIndex(button => /^(cancel|no)$/i.test(button)));
    // 启动失败可能在探针就绪前询问，仍按取消处理，避免卡住启动或反复重启。
    const manual = mode === 'manual' && Boolean(parent);
    const request = { type, title, message, detail, buttons, defaultId, cancelId, hasSignal: Boolean(signal) };
    record('dialog.showMessageBox', parent ? [parent, request] : [request], { id, manual });

    return new Promise(resolve => {
      function finish(outcome, response) {
        signal?.removeEventListener('abort', abort);
        pending.delete(id);
        record('dialog.showMessageBox.result', [], { id, outcome, response });
        resolve({ response, checkboxChecked });
      }
      function abort() { finish('aborted', cancelId); }

      if (signal?.aborted) abort();
      else if (!manual) finish('canceled', cancelId);
      else {
        signal?.addEventListener('abort', abort, { once: true });
        pending.set(id, response => {
          if (!Number.isInteger(response) || response < 0 || response >= buttons.length) return false;
          finish('answered', response);
          return true;
        });
      }
    });
  };

  return (id, response) => pending.get(id)?.(response) ?? false;
};
