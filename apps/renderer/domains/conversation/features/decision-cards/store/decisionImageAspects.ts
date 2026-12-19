import { shallowReactive } from 'vue';

/**
 * 图片宽高比按内容摘要记住。卡片滚出视口会卸载，再滚回来重新取图时先按这个比例占位，
 * 否则整段对话会先缩短再撑开。
 */
const aspects = shallowReactive(new Map<string, string>());
const DEFAULT_ASPECT = '16 / 10';

export function readDecisionImageAspect(sha256: string): string {
  return aspects.get(sha256) ?? DEFAULT_ASPECT;
}

export function rememberDecisionImageAspect(sha256: string, width: number, height: number): void {
  if (width > 0 && height > 0) aspects.set(sha256, `${width} / ${height}`);
}
