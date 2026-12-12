const COPIES = {
  zh: {
    repeatedCrash: 'Linnya 窗口在短时间内多次出错',
    retry: '已暂停自动重新加载。你可以重新加载窗口，或退出 Linnya。',
    unresponsive: 'Linnya 窗口没有响应',
    unsaved: '可以继续等待。重新加载会丢失尚未保存的修改。',
    reload: '重新加载',
    quit: '退出',
    wait: '等待',
  },
  en: {
    repeatedCrash: 'The Linnya window has crashed repeatedly',
    retry: 'Automatic reloads are paused. You can reload the window or quit Linnya.',
    unresponsive: 'The Linnya window is not responding',
    unsaved: 'You can keep waiting. Reloading will discard unsaved changes.',
    reload: 'Reload',
    quit: 'Quit',
    wait: 'Wait',
  },
};

// 页面可能已经消失，原生对话框和启动失败提示一样由 Main 独立提供。
export function describeRendererRecoveryDialog(kind: 'crash' | 'unresponsive', locale: string) {
  const copy = locale.toLowerCase().startsWith('zh') ? COPIES.zh : COPIES.en;
  return kind === 'crash'
    ? { message: copy.repeatedCrash, detail: copy.retry, buttons: [copy.reload, copy.quit] }
    : { message: copy.unresponsive, detail: copy.unsaved, buttons: [copy.wait, copy.reload] };
}
