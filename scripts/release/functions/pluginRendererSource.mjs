const NON_PRODUCT_DIRECTORIES = new Set(['__tests__', 'testing', 'testkit', 'dev']);

/**
 * 插件 Renderer 源码里会进入产物的文件。
 *
 * 产物检查用源码的运行时引用推出产物必须带哪些宿主入口。测试、测试夹具和独立预览（dev/）不打包，
 * 把它们的引用算进来，会在正式代码不再使用某个入口时误报“产物缺少宿主入口”。
 */
export function isShippedRendererSource(relativePath) {
  const segments = relativePath.split(/[\\/]/u);
  const fileName = segments.pop() ?? '';
  return /\.(?:js|jsx|ts|tsx|vue)$/u.test(fileName)
    && !/\.(?:test|spec)\./u.test(fileName)
    && !segments.some(segment => NON_PRODUCT_DIRECTORIES.has(segment));
}
