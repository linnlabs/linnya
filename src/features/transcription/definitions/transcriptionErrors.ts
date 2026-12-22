export class TranscriptionModelUnavailableError extends Error {
  constructor() {
    super('No audio transcription model is available');
    this.name = 'TranscriptionModelUnavailableError';
  }
}

/** 供应商拒绝请求。只带 HTTP 状态，不带响应正文。字段不叫 statusCode，避免被当成本机接口的响应码。 */
export class TranscriptionProviderError extends Error {
  constructor(message: string, readonly providerStatus: number) {
    super(message);
    this.name = 'TranscriptionProviderError';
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
