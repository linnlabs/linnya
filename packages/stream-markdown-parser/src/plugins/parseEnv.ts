/**
 * `md.parse(src, env)` 的 env 里带上“正文是否已写完”。
 *
 * 为什么：部分插件会把文末“看起来像写到一半的 HTML 标签”（如 `<b`）先藏起来，
 * 等 `>` 到了再显示，这只适用于流式增长中的正文。写完的正文里 `a<b 时成立` 就是普通文字，
 * 藏起来就是丢字。插件读不到 ParseOptions，只能经 env 得知。
 */
const CONTENT_COMPLETE_KEY = 'streamMarkdownContentComplete'

export function createParseEnv(contentComplete: boolean): Record<string, unknown> {
  return { [CONTENT_COMPLETE_KEY]: contentComplete }
}

export function isContentCompleteEnv(env: unknown): boolean {
  return typeof env === 'object' && env !== null && Reflect.get(env, CONTENT_COMPLETE_KEY) === true
}
