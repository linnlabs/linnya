/**
 * markdown-it 没认成加粗、留在文字里的 `**` 的补认规则。
 *
 * 为什么还要补认：markdown-it（CommonMark）在 `**` 紧贴中文标点时不认加粗，
 * 例如 `**注意：**请先备份`，而模型很常这样写。正式的中文标点规则另行接入；
 * 在那之前只补认“写完整的一对”，并且绝不改动文字本身：
 * - 只看恰好两个星号的 `**`，`*`、`***`、`****` 一律按原文；
 * - 开头的 `**` 后面必须紧跟非空白字符，结尾的 `**` 前面必须紧跟非空白字符，
 *   所以 `a ** b`、`未闭合的 ** 加粗分隔符` 不会被配对；
 * - 配不上对的 `**` 按原文显示（`2**32`、`apps/renderer/**`）。
 * 唯一例外是流式文末：最后一个没配上对的 `**` 视为正在打字的加粗，先按加粗显示，
 * 避免逐字打出时先露出星号、写完再跳成加粗。
 */
export type StrongFallbackSegment
  = | { readonly kind: 'text', readonly text: string }
    | { readonly kind: 'strong', readonly text: string }

interface DelimiterRun {
  readonly start: number
  readonly length: number
}

const STAR_RUN_RE = /\*+/g
const WHITESPACE_RE = /\s/

function isNonSpace(char: string | undefined): boolean {
  return char !== undefined && !WHITESPACE_RE.test(char)
}

function findDoubleStarRuns(content: string): DelimiterRun[] {
  const runs: DelimiterRun[] = []
  for (const match of content.matchAll(STAR_RUN_RE)) {
    if (match[0].length === 2 && match.index !== undefined)
      runs.push({ start: match.index, length: 2 })
  }
  return runs
}

/**
 * 返回 null 表示没有可补认的加粗，调用方按原文处理。
 * 返回的各段文字按顺序拼回去，等于原文去掉被认成加粗的那几对 `**`。
 */
export function splitUnrecognizedStrong(
  content: string,
  options: { readonly streamingTail: boolean },
): StrongFallbackSegment[] | null {
  const runs = findDoubleStarRuns(content)
  if (runs.length === 0)
    return null

  const pairs: Array<{ readonly open: DelimiterRun, readonly close: DelimiterRun }> = []
  let opener: DelimiterRun | null = null
  for (const run of runs) {
    const before = content[run.start - 1]
    const after = content[run.start + run.length]
    if (opener && isNonSpace(before)) {
      pairs.push({ open: opener, close: run })
      opener = null
    }
    else if (isNonSpace(after)) {
      // 后一个能开头的 `**` 取代前一个：前一个此后再也配不上对，按原文。
      opener = run
    }
  }

  const trailingOpener = options.streamingTail ? opener : null
  if (pairs.length === 0 && !trailingOpener)
    return null

  const segments: StrongFallbackSegment[] = []
  let cursor = 0
  const pushText = (end: number) => {
    if (end > cursor)
      segments.push({ kind: 'text', text: content.slice(cursor, end) })
  }
  for (const { open, close } of pairs) {
    pushText(open.start)
    segments.push({ kind: 'strong', text: content.slice(open.start + open.length, close.start) })
    cursor = close.start + close.length
  }
  if (trailingOpener) {
    pushText(trailingOpener.start)
    segments.push({ kind: 'strong', text: content.slice(trailingOpener.start + trailingOpener.length) })
    cursor = content.length
  }
  pushText(content.length)
  return segments
}
