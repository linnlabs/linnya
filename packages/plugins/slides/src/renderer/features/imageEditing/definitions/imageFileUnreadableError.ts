/**
 * 浏览器读不出用户选的图片文件（文件已被移走、没有读取权限等）。用户换一张图即可，
 * 所以单独成类；说明文字由调用方按界面语言给出，这里只保留浏览器原文供诊断日志。
 */
export class ImageFileUnreadableError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'ImageFileUnreadableError';
  }
}
