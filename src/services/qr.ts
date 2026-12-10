export const MAX_QR_IMAGE_BYTES = 12 * 1024 * 1024;

export function passportIdFromQR(value: string, origin: string, publicOrigin?: string): string {
  let url: URL;
  try {
    url = new URL(value.trim(), origin);
  } catch {
    throw new Error('This QR code does not contain a valid passport link.');
  }
  const trusted = new Set([new URL(origin).origin]);
  if (publicOrigin) trusted.add(new URL(publicOrigin).origin);
  // Previously downloaded localhost labels remain useful in this local demo.
  if (import.meta.env.DEV) {
    trusted.add('http://127.0.0.1:5173');
    trusted.add('http://localhost:5173');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !trusted.has(url.origin)) {
    throw new Error('This is not a Textile Trace passport for this website.');
  }
  const match = /^\/passport\/([a-zA-Z0-9_-]{1,100})\/?$/.exec(url.pathname);
  if (!match) throw new Error('This QR code is not a product passport. Scan a Textile Trace label.');
  return match[1];
}

export function validateQRImage(file: Pick<File, 'type' | 'size'>): void {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a PNG, JPG or WebP image. For HEIC photos, save a screenshot as JPG or PNG.');
  }
  if (!file.size) throw new Error('This image is empty. Choose another photo.');
  if (file.size > MAX_QR_IMAGE_BYTES) throw new Error('Choose an image smaller than 12 MB.');
}

export function cameraErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access was not allowed. Enable it in your browser settings, or choose a QR image from your gallery.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No matching camera was found. Try the other camera or choose a QR image.';
  }
  if (name === 'NotReadableError') return 'Your camera is busy. Close other camera apps and try again, or choose a QR image.';
  return 'The camera could not start. Try again or choose a QR image from your gallery.';
}
