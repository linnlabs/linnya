/**
 * KaTeX 渲染运行时（含 mhchem 化学公式扩展与官方样式表）。
 * 按需随会话公式节点或 Markdown 编辑器 chunk 一起加载，由 Vite 在解析异步模块前等待 CSS 就绪，
 * 避免首屏入口静态打包 katex/mhchem 与样式，同时保证首次公式渲染无 FOUC。
 */
import katex from 'katex';
import 'katex/contrib/mhchem';
import 'katex/dist/katex.min.css';

export { katex };
export const renderToString = katex.renderToString.bind(katex);
