/** 能在沙箱里直接看结果的代码语言。其他语言需要解释器或编译，不在页面里执行。 */
const RUNNABLE_LANGUAGES = new Set(['html', 'svg']);

export function canRunCodePreview(language: string | null | undefined): boolean {
  return RUNNABLE_LANGUAGES.has((language ?? '').trim().toLowerCase());
}

/**
 * 代码常由 AI 或外部内容给出，只当不可信内容处理：能执行自己的脚本，但不联网，
 * 图片、字体只认写在代码里的数据地址。策略放在最前面，后面的代码无法撤销。
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
].join('; ');

/** 先固定标准模式：代码自带的 DOCTYPE 排在策略之后会被忽略，页面就会退回怪异模式。 */
const HEAD = `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`;

/**
 * 代码放在里层框架，外层只有策略、没有代码。页面自己的策略管不住它把整个框架跳转到外部网站，
 * 外层的策略不允许内嵌任何网址，里层的跳转才会被拦下。只留一层就又能联网了。
 */
export function buildCodePreviewDocument(code: string): string {
  const inner = `${HEAD}${code}`.replace(/&/gu, '&amp;').replace(/"/gu, '&quot;');
  return `${HEAD}<style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style>`
    + `<iframe sandbox="allow-scripts" srcdoc="${inner}"></iframe>`;
}

/** 代码引用了网络上的脚本、样式或图片时，预览里会缺一块，需要向用户说明原因。 */
export function referencesNetwork(code: string): boolean {
  return /(?:src|href)\s*=\s*["']?(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\/|\bimport\s*(?:\(|[^;]*?from\s*)["']https?:/iu
    .test(code.replace(/<a\s[^>]*>/giu, ''));
}
