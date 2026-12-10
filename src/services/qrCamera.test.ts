import { describe, expect, it, vi } from 'vitest';
import type { BrowserQRCodeReader } from '@zxing/browser';
import { QRCamera } from './qrCamera';

type Callback = Parameters<BrowserQRCodeReader['decodeFromStream']>[2];
const video = {} as HTMLVideoElement;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { resolve, promise };
};
function media() {
  const stop = vi.fn();
  return { stop, stream: { getTracks: () => [{ stop }] } as unknown as MediaStream };
}

describe('camera lifetime', () => {
  it('releases a late permission grant after the user has stopped', async () => {
    const m = media();
    const permission = deferred<MediaStream>();
    const decodeFromStream = vi.fn();
    const getStream = vi.fn(() => permission.promise);
    const session = new QRCamera({ getStream, getReader: async () => ({ decodeFromStream }) });
    const start = session.start(video, 'environment', vi.fn());
    await vi.waitFor(() => expect(getStream).toHaveBeenCalled());
    session.stop(); permission.resolve(m.stream);
    expect(await start).toBe(false);
    expect(m.stop).toHaveBeenCalledOnce();
    expect(decodeFromStream).not.toHaveBeenCalled();
  });
  it('stops tracks immediately during video startup and stops late decoder controls', async () => {
    const m = media(); const stop = vi.fn();
    const pending = deferred<{ stop: () => void }>();
    const decodeFromStream = vi.fn(() => pending.promise);
    const session = new QRCamera({ getStream: async () => m.stream, getReader: async () => ({ decodeFromStream }) });
    const start = session.start(video, 'user', vi.fn());
    await vi.waitFor(() => expect(decodeFromStream).toHaveBeenCalled());
    session.stop(); expect(m.stop).toHaveBeenCalledOnce();
    pending.resolve({ stop });
    expect(await start).toBe(false);
    expect(stop).toHaveBeenCalledOnce();
  });
  it('delivers one result, stops the camera and ignores duplicate frames', async () => {
    const m = media(); const stop = vi.fn(); const onResult = vi.fn(); let callback!: Callback;
    const session = new QRCamera({ getStream: async () => m.stream, getReader: async () => ({
      decodeFromStream: async (_stream, _video, cb) => { callback = cb; return { stop }; },
    }) });
    expect(await session.start(video, 'environment', onResult)).toBe(true);
    const result = { getText: () => '/passport/p1' } as Parameters<Callback>[0];
    callback(result, undefined, { stop }); callback(result, undefined, { stop });
    expect(onResult).toHaveBeenCalledExactlyOnceWith('/passport/p1');
    expect(m.stop).toHaveBeenCalledOnce();
  });
  it('releases tracks if decoder startup fails', async () => {
    const m = media();
    const session = new QRCamera({ getStream: async () => m.stream, getReader: async () => ({
      decodeFromStream: async () => { throw new Error('video failed'); },
    }) });
    await expect(session.start(video, 'environment', vi.fn())).rejects.toThrow('video failed');
    expect(m.stop).toHaveBeenCalledOnce();
  });
});
