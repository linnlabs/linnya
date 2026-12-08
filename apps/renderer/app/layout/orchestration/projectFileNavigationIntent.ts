/** 当前渲染窗口只展示一份项目文件选择。启动就绪和用户选择分开，文件树可先显示。 */
let starting: Promise<void> | undefined;
let selection = 0;

/** 跟随应用原本的初始化，包括最后的文件处理器登记；不会再次触发插件加载。 */
export function trackInitialDocumentRegistration(registration: Promise<void>): Promise<void> {
  starting = registration.finally(() => { starting = undefined; });
  return starting;
}

export function cancelProjectFileNavigation(): void {
  selection++;
}

/** 等待插件或查询最近文件期间，后点的文件和新的导航范围优先。 */
export function beginProjectFileNavigation() {
  const requested = ++selection;
  return { ready: starting, isCurrent: () => requested === selection };
}
