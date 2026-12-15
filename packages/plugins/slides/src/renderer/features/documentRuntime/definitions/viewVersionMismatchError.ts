/** 前端与正在运行的后台使用不同的视图协议。读取层只报这个事实，给用户看的文字由文稿运行时按界面语言生成。 */
export class ViewVersionMismatchError extends Error {
  constructor(expected: number, received: number) {
    super(`Slides view format mismatch: expected ${expected}, received ${received}`);
    this.name = 'ViewVersionMismatchError';
  }
}
