export class FileVersionConflictError extends Error {
  constructor(public readonly path: string) {
    super(`File changed since it was read: ${path}`);
    this.name = 'FileVersionConflictError';
  }
}
