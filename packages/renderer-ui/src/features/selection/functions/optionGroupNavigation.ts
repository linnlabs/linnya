/**
 * 方向键在一组单选项里移动后的位置：跳过禁用项，到头接到另一端（WAI-ARIA 单选组的规则）。
 * 返回 null 表示这个键不归选项组处理，或没有别的项可去。
 */
export function moveOptionIndex(
  key: string,
  index: number,
  options: readonly { readonly disabled?: boolean }[],
): number | null {
  const enabled = options.flatMap((option, at) => (option.disabled ? [] : [at]));
  if (enabled.length === 0) return null;
  const position = enabled.indexOf(index);
  const target = (() => {
    switch (key) {
      case 'ArrowRight':
      case 'ArrowDown':
        return enabled[(position + 1) % enabled.length];
      case 'ArrowLeft':
      case 'ArrowUp':
        return enabled[position <= 0 ? enabled.length - 1 : position - 1];
      case 'Home':
        return enabled[0];
      case 'End':
        return enabled[enabled.length - 1];
      default:
        return undefined;
    }
  })();
  return target === undefined || target === index ? null : target;
}
