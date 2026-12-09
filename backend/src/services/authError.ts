export class AuthError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

export const invalidCredentials = () => new AuthError(401, 'Invalid email or password.');
export const invalidSession = () => new AuthError(401, 'Authentication required or token is invalid.');
