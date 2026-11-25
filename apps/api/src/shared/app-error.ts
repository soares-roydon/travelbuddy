export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    public readonly detail: string,
    public readonly extras?: Record<string, unknown>,
  ) {
    super(detail);
    this.name = 'AppError';
  }
}
