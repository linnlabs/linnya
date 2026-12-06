/**
 * 焦点是否在可输入文字的控件上（输入框、多行框、可编辑区域）。
 * 用来判断“把焦点交还画布”会不会打断正在进行的就地输入。
 */
export function canvasTextEntryFocused(root: Pick<Document, 'activeElement'> = document): boolean {
  const active = root.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable === true)
  );
}
