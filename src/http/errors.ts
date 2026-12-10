export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code);
  }
}

export const badRequest = (code: string) => new ApiError(400, code);
export const conflict = (code: string) => new ApiError(409, code);
