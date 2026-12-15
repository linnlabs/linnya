/** 复制期间文稿修订已前进，调用方需在最新画面上重新复制。 */
export class PresentationCopyDocumentChangedError extends Error {
  readonly name = 'PresentationCopyDocumentChangedError';

  constructor() {
    super('文稿已变化，请重新复制。');
  }
}

/** 选中的对象属于组合或复杂类型，不支持独立复制，只能复制整页幻灯片。 */
export class PresentationCopyUnsupportedTargetError extends Error {
  readonly name = 'PresentationCopyUnsupportedTargetError';

  constructor(message: string) {
    super(message);
  }
}

/** 当前运行实例未装配图片导入能力，或图片存储不可用。 */
export class PresentationImageImportUnavailableError extends Error {
  readonly name = 'PresentationImageImportUnavailableError';

  constructor() {
    super('图片导入暂不可用。');
  }
}
