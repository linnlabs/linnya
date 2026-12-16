/**
 * @file windowPaste.ts
 * @description 插件请求宿主在当前窗口焦点元素上触发一次粘贴的窄门面。
 *
 * 只转交请求并返回结果，不暴露剪贴板内容或 Electron 对象；真实实现由 app 层注册。
 */

import type {
  RendererWindowPastePort,
  WindowPasteResult,
} from '@linnya/plugin-host-contract/renderer/windowPaste';

export type {
  RendererWindowPastePort,
  WindowPasteResult,
} from '@linnya/plugin-host-contract/renderer/windowPaste';

let activePort: RendererWindowPastePort | undefined;

export function registerRendererWindowPastePort(
  port: RendererWindowPastePort,
): () => void {
  if (activePort) {
    throw new Error('[renderer-window-paste-port] window paste port 重复注册');
  }
  activePort = port;
  return () => {
    if (activePort === port) {
      activePort = undefined;
    }
  };
}

export function clearRendererWindowPastePortForTest(): void {
  activePort = undefined;
}

export function triggerPaste(): Promise<WindowPasteResult> {
  if (!activePort) {
    throw new Error('[renderer-window-paste-port] window paste port 尚未注册');
  }
  return activePort.triggerPaste();
}
