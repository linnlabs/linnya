// Annotation 的 TypeScript 公开入口：不引入 UI 组件与 JS 旧入口，供剪贴板等 TS 模块使用。
export { remapPastedAnnotations } from './functions/remapPastedAnnotations'
export { annotationCreateShortcutLabel } from './definitions/annotationShortcut'
