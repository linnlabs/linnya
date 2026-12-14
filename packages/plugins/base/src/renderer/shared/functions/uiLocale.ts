/**
 * 插件界面当前语言，取宿主写在 `<html lang>` 上的值；没有（测试环境、还没挂上宿主）时按中文。
 * 表格里的日期、数字缩写、时间写法都按它取，与宿主的历史时间写法一致。
 * 每次调用现取，不缓存：宿主切换语言后下一次渲染就跟上。
 */
export function currentUiLocale(): string {
  return (typeof document === 'undefined' ? '' : document.documentElement.lang) || 'zh-CN';
}
