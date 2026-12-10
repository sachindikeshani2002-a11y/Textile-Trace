import type { BrowserQRCodeReader, IScannerControls } from '@zxing/browser';

type Reader = Pick<BrowserQRCodeReader, 'decodeFromStream'>;
type CameraDependencies = {
  getStream: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  getReader: () => Promise<Reader>;
};

// Own the stream before starting the decoder so cancellation also works while
// the permission prompt or video startup is still pending.
export class QRCamera {
  private generation = 0;
  private stream?: MediaStream;
  private controls?: IScannerControls;

  constructor(private dependencies: CameraDependencies = {
    getStream: constraints => navigator.mediaDevices.getUserMedia(constraints),
    getReader: async () => {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      return new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 250 });
    },
  }) {}

  stop(): void {
    this.generation++;
    this.controls?.stop();
    this.controls = undefined;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = undefined;
  }

  async start(video: HTMLVideoElement, facing: 'environment' | 'user', onResult: (text: string) => void): Promise<boolean> {
    this.stop();
    const generation = this.generation;
    try {
      const reader = await this.dependencies.getReader();
      if (generation !== this.generation) return false;
      const stream = await this.dependencies.getStream({ audio: false, video: { facingMode: { ideal: facing } } });
      if (generation !== this.generation) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      this.stream = stream;
      const controls = await reader.decodeFromStream(stream, video, (result, _error, controls) => {
        if (generation !== this.generation) { controls.stop(); return; }
        if (result) {
          controls.stop();
          this.stop();
          onResult(result.getText());
        }
      });
      if (generation !== this.generation) { controls.stop(); return false; }
      this.controls = controls;
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.stop();
      throw error;
    }
  }
}
