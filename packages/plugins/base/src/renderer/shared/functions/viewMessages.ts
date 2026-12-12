import {
  defaultGridMessageTranslate,
  interpolateGridMessage,
  type GridTranslateFn,
} from '../../features/grid/messages';

export function viewMessages<Key extends string>(catalog: Readonly<Record<Key, string>>) {
  const defaults: Readonly<Record<string, string>> = catalog;
  function translate(key: string): string {
    return Object.prototype.hasOwnProperty.call(defaults, key)
      ? defaults[key]
      : defaultGridMessageTranslate(key);
  }
  function format(
    translator: GridTranslateFn | undefined,
    key: Key,
    params?: Readonly<Record<string, string | number>>
  ) {
    const value = translator?.(key) ?? key;
    return interpolateGridMessage(value === key ? catalog[key] : value, params);
  }
  return { translate, format };
}
