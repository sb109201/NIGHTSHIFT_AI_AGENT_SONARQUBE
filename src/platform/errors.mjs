// Error kinds the orchestrator treats differently: only retryable ones are run again.
export class PermissionError extends Error {
  retryable = false;
}

export class TransientError extends Error {
  retryable = true;
}

export class TaskTimeoutError extends Error {
  retryable = true;
  constructor(ms) {
    super(`timed out after ${ms} ms`);
  }
}

export class CancelledError extends Error {
  retryable = false;
  constructor() {
    super("cancelled");
  }
}
