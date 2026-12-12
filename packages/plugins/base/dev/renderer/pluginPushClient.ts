// 独立开发页不连桌面推送总线；返回空注销函数。
export function onRendererPluginPush(): () => void {
  return () => {};
}
