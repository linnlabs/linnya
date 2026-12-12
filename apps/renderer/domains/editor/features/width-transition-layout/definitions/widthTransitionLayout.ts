import type { InjectionKey, Ref } from 'vue';

/**
 * 外层布局提供：编辑器所在窗格的宽度此刻是否正被 CSS 过渡逐帧改变（例如左侧栏按钮收放的 300ms）。
 * 拖拽分割条这类逐帧硬夹紧的实时布局不算，不能提供 true。
 * 没有提供时（编辑器不在会随侧栏变宽的窗格里）视为从不过渡。
 */
export const EDITOR_WIDTH_TRANSITION_ACTIVE_KEY: InjectionKey<Readonly<Ref<boolean>>> = Symbol('editor-width-transition-active');

/** 过渡期间加在文档视图根节点上；类名同时写在 styles/widthTransitionLayout.css，两处必须一致。 */
export const EDITOR_WIDTH_TRANSITION_CLASS = 'editor-width-transition';
