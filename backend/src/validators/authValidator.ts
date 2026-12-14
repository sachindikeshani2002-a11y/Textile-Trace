import { AuthError } from '../services/authError.js';

function bodyWithFields(body: unknown, fields: string[]): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== fields.length ||
      Object.keys(body).some(key => !fields.includes(key)) ||
      fields.some(key => typeof (body as Record<string, unknown>)[key] !== 'string')) {
    throw new AuthError(400, `Provide only ${fields.join(', ')} as strings.`);
  }
  return body as Record<string, unknown>;
}

function emailInput(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AuthError(400, 'Provide a valid email address.');
  }
  return email;
}

function passwordInput(value: string, registration: boolean): string {
  // Never trim/normalize passwords, and never silently truncate bcrypt inputs.
  if (!value.length || Buffer.byteLength(value, 'utf8') > 72 || value.includes('\0') ||
      (registration && (Array.from(value).length < 12 || !value.trim()))) {
    throw new AuthError(400, registration
      ? 'Password must contain at least 12 characters and at most 72 UTF-8 bytes, without null characters.'
      : 'Provide a password of at most 72 UTF-8 bytes, without null characters.');
  }
  return value;
}

export function validateRegistration(body: unknown) {
  const input = bodyWithFields(body, ['fullName', 'email', 'password']);
  const fullName = (input.fullName as string).trim().replace(/\s+/gu, ' ');
  if (!fullName || fullName.length > 120 || /[\u0000-\u001f\u007f]/u.test(fullName)) {
    throw new AuthError(400, 'Full name must contain between 1 and 120 characters without control characters.');
  }
  return {
    fullName,
    email: emailInput(input.email as string),
    password: passwordInput(input.password as string, true),
  };
}

export function validateLogin(body: unknown) {
  const input = bodyWithFields(body, ['email', 'password']);
  return {
    email: emailInput(input.email as string),
    password: passwordInput(input.password as string, false),
  };
}
