// Keep deployment URL construction independent of request Host and forwarding headers.
export function publicPassportOrigin(value: string | undefined, nodeEnv: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  try {
    const input = value.trim();
    if (input.length > 253 || !/^https?:\/\/[^/?#\\\s]+\/?$/i.test(input)) throw new Error();
    const url = new URL(input);
    const devLoopback = nodeEnv === 'development' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || input.includes('@') || input.includes('%') ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && devLoopback))) throw new Error();
    return url.origin;
  } catch {
    throw new Error('PUBLIC_PASSPORT_FRONTEND_URL must be an HTTPS origin or a development loopback HTTP origin.');
  }
}

export function publicPassportUrl(origin: string, publicId: string) {
  return origin + '/passport/' + publicId;
}
