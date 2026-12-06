import { INTERNAL_SLICE_MIME, type InternalSlicePayload } from '../../../extensions/clipboard/definitions/internalClipboard';

/**
 * 把引用写进系统剪贴板：Linnya 内部粘贴读原样内容（经各块 transformPasted 换新引用编号），
 * 外部应用读文字。自定义类型只能在 copy 事件里写，所以临时接管一次 copy 事件；
 * 在捕获阶段拦下，编辑器自己的复制逻辑不会再把选区写进去。
 */
export function writeReferenceClipboard(payload: InternalSlicePayload, text: string): boolean {
  let written = false;
  const write = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData(INTERNAL_SLICE_MIME, JSON.stringify(payload));
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    event.stopImmediatePropagation();
    written = true;
  };
  window.addEventListener('copy', write, { capture: true });
  try {
    document.execCommand('copy');
  } finally {
    window.removeEventListener('copy', write, { capture: true });
  }
  return written;
}
