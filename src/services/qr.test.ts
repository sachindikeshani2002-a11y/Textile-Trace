import { describe, expect, it } from 'vitest';
import { BarcodeFormat, BinaryBitmap, HybridBinarizer, QRCodeReader, QRCodeWriter, RGBLuminanceSource } from '@zxing/library';
import { cameraErrorMessage, MAX_QR_IMAGE_BYTES, passportIdFromQR, validateQRImage } from './qr';

const origin = 'https://textile.example';
describe('QR passport resolution', () => {
  it('reads an actual generated QR image and resolves its product', () => {
    const matrix = new QRCodeWriter().encode(`${origin}/passport/p1`, BarcodeFormat.QR_CODE, 300, 300, new Map());
    const pixels = new Int32Array(300 * 300);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) pixels[y * 300 + x] = matrix.get(x, y) ? 0 : 0xffffff;
    const decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, 300, 300))));
    expect(passportIdFromQR(decoded.getText(), origin)).toBe('p1');
  });
  it('supports relative links, UUIDs and the configured phone-accessible origin', () => {
    expect(passportIdFromQR('/passport/p2', origin)).toBe('p2');
    expect(passportIdFromQR('http://192.168.1.20:5173/passport/abc-123/', origin, 'http://192.168.1.20:5173')).toBe('abc-123');
    expect(passportIdFromQR(`${origin}/passport/p1?source=label`, origin)).toBe('p1');
  });
  it.each(['https://evil.example/passport/p1', 'javascript:alert(1)', 'data:text/html,hello', '//evil.example/passport/p1', 'https://name:secret@textile.example/passport/p1', '/app/products/p1', '/passport/p1/edit', '/passport/%2f..', 'not a qr link'])('rejects unrelated or unsafe code: %s', value => {
    expect(() => passportIdFromQR(value, origin)).toThrow();
  });
});

describe('QR image validation and camera recovery', () => {
  it('allows supported gallery images and rejects PDFs, SVG, HEIC, empty and oversized files', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) expect(() => validateQRImage({ type, size: 1024 })).not.toThrow();
    for (const type of ['application/pdf', 'image/svg+xml', 'image/heic']) expect(() => validateQRImage({ type, size: 1024 })).toThrow();
    expect(() => validateQRImage({ type: 'image/png', size: 0 })).toThrow(/empty/);
    expect(() => validateQRImage({ type: 'image/png', size: MAX_QR_IMAGE_BYTES + 1 })).toThrow(/12 MB/);
  });
  it('offers gallery recovery when camera access is denied, unavailable or busy', () => {
    for (const name of ['NotAllowedError', 'NotFoundError', 'NotReadableError']) {
      expect(cameraErrorMessage(Object.assign(new Error(), { name }))).toMatch(/image|gallery/);
    }
  });
});
