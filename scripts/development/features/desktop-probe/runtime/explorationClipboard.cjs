'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__linnyaProbeClipboardEffect', operation => {
  ipcRenderer.send('linnya-probe:clipboard-effect', operation);
});

contextBridge.executeInMainWorld({
  // Electron 序列化这个函数到页面世界，必须在函数内部保留全部状态。
  func: () => {
    const record = window.__linnyaProbeClipboardEffect;
    const clipboard = navigator.clipboard;
    const nativeEdit = Document.prototype.execCommand;
    const operations = { c: 'copy', x: 'cut', v: 'paste' };
    let contents = [];
    // copy 事件里 setData 保存的是字符串。自定义编辑器切片也要原样送回 paste，不能按 MIME 前缀猜成附件。
    const stringItems = new WeakSet();

    function storeText(text) {
      contents = [new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }) })];
    }
    async function readText() {
      const item = contents.find(entry => entry.types.includes('text/plain'));
      return item ? (await item.getType('text/plain')).text() : '';
    }
    if (clipboard) {
      clipboard.write = async items => { contents = [...items]; record('write'); };
      clipboard.writeText = async text => { storeText(text); record('writeText'); };
      clipboard.read = async () => [...contents];
      clipboard.readText = readText;
    }

    const simulatedEvents = new WeakSet();
    function dispatchClipboard(target, action, data) {
      const event = new ClipboardEvent(action, { clipboardData: data, bubbles: true, cancelable: true, composed: true });
      simulatedEvents.add(event);
      return target.dispatchEvent(event);
    }

    function copyOrCut(action, target) {
      const data = new DataTransfer();
      const standard = dispatchClipboard(target, action, data);
      if (data.types.length) {
        contents = [new ClipboardItem(Object.fromEntries(data.types.map(type => [
          type, new Blob([data.getData(type)], { type }),
        ])))];
        stringItems.add(contents[0]);
      } else if (standard) {
        const hasSelection = typeof target.selectionStart === 'number';
        storeText(hasSelection ? target.value.slice(target.selectionStart, target.selectionEnd) : String(window.getSelection()));
      }
      if (standard && action === 'cut') nativeEdit.call(document, 'delete');
    }

    async function paste(target) {
      const data = new DataTransfer();
      for (const item of contents) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (stringItems.has(item) || type.startsWith('text/')) data.setData(type, await blob.text());
          else data.items.add(new File([blob], 'probe-clipboard', { type }));
        }
      }
      if (dispatchClipboard(target, 'paste', data) && target === document.activeElement && data.types.includes('text/plain')) {
        nativeEdit.call(document, 'insertText', false, data.getData('text/plain'));
      }
    }

    function edit(action) {
      const target = document.activeElement;
      record(action);
      if (action === 'paste') void paste(target);
      else copyOrCut(action, target);
    }

    // 本地事件仍经过产品的 copy/cut/paste 处理器，原生事件里的系统数据留在探针边界之外。
    for (const action of Object.values(operations)) {
      window.addEventListener(action, event => {
        if (simulatedEvents.has(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
    }
    window.addEventListener('keydown', event => {
      const action = operations[event.key.toLowerCase()];
      if (!action || (!event.metaKey && !event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      edit(action);
    }, true);
    Document.prototype.execCommand = function execCommand(command, ...args) {
      const action = command.toLowerCase();
      if (!Object.values(operations).includes(action)) return nativeEdit.call(this, command, ...args);
      edit(action);
      return true;
    };
    Object.defineProperty(window, '__linnyaProbeClipboardReady', { value: true });
  },
});
