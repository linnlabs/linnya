const OPEN = '<think>';
const CLOSE = '</think>';

/** 每次尝试单独持有状态。只保留可能组成标签的短尾巴，不缓存隐藏正文。 */
export function createVisibleAnswer() {
  let pending = '';
  let depth = 0;
  let text = '';

  function push(chunk: string): string {
    const source = pending + chunk;
    pending = '';
    let visible = '';
    let cursor = 0;
    while (cursor < source.length) {
      const start = source.indexOf('<', cursor);
      if (depth === 0) visible += source.slice(cursor, start < 0 ? source.length : start);
      if (start < 0) break;
      const candidate = source.slice(start, start + CLOSE.length).toLowerCase();
      if (candidate.startsWith(OPEN)) {
        depth++;
        cursor = start + OPEN.length;
      } else if (candidate === CLOSE) {
        depth = Math.max(0, depth - 1);
        cursor = start + CLOSE.length;
      } else if (OPEN.startsWith(candidate) || CLOSE.startsWith(candidate)) {
        pending = source.slice(start);
        break;
      } else {
        if (depth === 0) visible += '<';
        cursor = start + 1;
      }
    }
    text += visible;
    return visible;
  }

  function finish() {
    // 只有正常收尾时才能判定孤立的“小于号”等是正文。未闭合思考段的尾部仍须丢弃。
    const tail = depth === 0 ? pending : '';
    pending = '';
    text += tail;
    return { text, tail };
  }

  return { push, finish };
}
