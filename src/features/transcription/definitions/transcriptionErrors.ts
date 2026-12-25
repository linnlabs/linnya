export class TranscriptionModelUnavailableError extends Error {
  constructor() {
    super('No audio transcription model is available');
    this.name = 'TranscriptionModelUnavailableError';
  }
}

export type TranscriptionFailureKind = 'aborted' | 'provider' | 'transport' | 'protocol';

/** 转写请求失败。只带稳定分类，不带供应商的错误原文。 */
export class TranscriptionFailure extends Error {
  constructor(
    readonly kind: TranscriptionFailureKind,
    readonly code: string,
    readonly retryable: boolean,
    message: string
  ) {
    super(message);
    this.name = 'TranscriptionFailure';
  }
}

export class TranscriptionServiceUnavailableError extends Error {
  constructor() {
    super('Transcription service is unavailable');
    this.name = 'TranscriptionServiceUnavailableError';
  }
}

export class TranscriptionAudioFileMissingError extends Error {
  constructor() {
    super('Transcription audio file is missing');
    this.name = 'TranscriptionAudioFileMissingError';
  }
}
