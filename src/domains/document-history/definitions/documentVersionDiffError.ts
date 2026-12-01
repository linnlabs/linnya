import type { DocumentVersionDiffFailureCode } from '@app/schemas/document-version-diff';

export class DocumentVersionDiffError extends Error {
  readonly code: DocumentVersionDiffFailureCode;
  readonly availableOrders?: readonly number[];
  readonly cause?: unknown;

  constructor(
    code: DocumentVersionDiffFailureCode,
    message?: string,
    options?: {
      readonly availableOrders?: readonly number[];
      readonly cause?: unknown;
    },
  ) {
    super(message ?? `Document version diff failed: ${code}`);
    this.name = 'DocumentVersionDiffError';
    this.code = code;
    this.availableOrders = options?.availableOrders;
    this.cause = options?.cause;
  }
}
