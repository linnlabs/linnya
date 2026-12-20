export class RunRuntimeCompatibilityError extends Error {
  readonly code = 'RUN_RUNTIME_INCOMPATIBLE';

  constructor(message: string) {
    super(message);
    this.name = 'RunRuntimeCompatibilityError';
  }
}
