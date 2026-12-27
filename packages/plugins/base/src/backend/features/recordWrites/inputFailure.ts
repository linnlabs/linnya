import type { BaseUniqueConflict } from '../../../shared/definitions/view';

export class InputFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fieldId?: string,
    readonly conflict?: BaseUniqueConflict
  ) {
    super(message);
  }
}
