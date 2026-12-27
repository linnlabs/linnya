/** 这项改动只有用户能做。说明直接交给调用方的 Agent。 */
export class ScheduledTaskPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScheduledTaskPermissionError';
  }
}
