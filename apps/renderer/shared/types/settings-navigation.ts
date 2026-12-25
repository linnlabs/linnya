/** 打开某一设置页时一并交给它的参数；含义归那一页所属的 domain，设置壳只负责转交。 */
export type SettingsPageEntry = Readonly<Record<string, string | null>>;

/** 一次“打开设置”的请求。每次打开都是新对象，设置已经开着时再次请求同一页也能识别。 */
export interface SettingsOpenRequest {
  /** 为 null 时停在默认页。 */
  readonly tabId: string | null;
  readonly entry: SettingsPageEntry | null;
}
