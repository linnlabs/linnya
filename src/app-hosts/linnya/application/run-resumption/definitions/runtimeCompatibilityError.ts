export class RunRuntimeCompatibilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunRuntimeCompatibilityError';
  }
}
