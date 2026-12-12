// 窗格宽度过渡期间只逐帧重排视口附近的正文块；外层布局通过注入键告诉编辑器“宽度正在过渡”。
export { EDITOR_WIDTH_TRANSITION_ACTIVE_KEY } from './definitions/widthTransitionLayout';
export { useWidthTransitionLayout } from './orchestration/useWidthTransitionLayout';
