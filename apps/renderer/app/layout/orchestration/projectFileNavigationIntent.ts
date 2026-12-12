/** 当前渲染窗口只展示一份项目文件选择。启动就绪和用户选择分开，文件树可先显示。 */
let starting: Promise<void> | undefined;
let selection = 0;
let pendingNodeType: string | undefined;

/** 只影响首批预热顺序，文件打开仍由原来的导航请求负责。 */
export function readPendingProjectFileNodeType(): string | undefined {
  return pendingNodeType;
}

/** 跟随应用原本的初始化，包括最后的文件处理器登记；不会再次触发插件加载。 */
export function trackInitialDocumentRegistration(registration: Promise<void>): Promise<void> {
  starting = registration.finally(() => {
    starting = undefined;
    pendingNodeType = undefined;
  });
  return starting;
}

export function cancelProjectFileNavigation(): void {
  selection++;
  pendingNodeType = undefined;
}

/** 等待插件或查询最近文件期间，后点的文件和新的导航范围优先。 */
export function beginProjectFileNavigation(nodeType?: string) {
  pendingNodeType = starting ? nodeType : undefined;
  const requested = ++selection;
  return { ready: starting, isCurrent: () => requested === selection };
}
