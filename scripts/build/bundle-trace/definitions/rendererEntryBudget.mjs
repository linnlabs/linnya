/**
 * Desktop Renderer 首屏入口（dist/renderer/index.html）体积与静态依赖预算。
 * 只约束首屏加载的 entry chunk、modulepreload JS 与首屏 CSS，防止编辑器、公式、画布或幻灯片依赖回流入口。
 * 界面脚本输出为 ASCII，一个汉字占 6 字节；JS 上限按这种写法标定，留给新代码的余量与改写前相同。
 */
export const RENDERER_ENTRY_BUDGET = Object.freeze({
  /** index.html 直接挂载的主入口 chunk（index-*.js）上限字节数。 */
  maxEntryChunkJsBytes: 1_684_000,
  /** index.html 同步入口 + modulepreload 预加载 JS 合计上限字节数。 */
  maxInitialJsBytes: 2_380_000,
  /** index.html 同步挂载的 CSS 合计上限字节数。 */
  maxInitialCssBytes: 580_000,
  /** 禁止进入首屏同步 JS 依赖图的重型业务/插件 npm 包。 */
  forbiddenInitialPackages: Object.freeze([
    'konva',
    'vue-konva',
    'katex',
    '@tiptap/core',
    '@tiptap/vue-3',
    'prosemirror-view',
    'prosemirror-state',
    'prosemirror-model',
    'markdown-it',
    'highlight.js',
    'lowlight',
  ]),
});
