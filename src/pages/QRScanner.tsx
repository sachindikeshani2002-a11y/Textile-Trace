import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { Camera, CameraOff, ImagePlus, ScanLine, SwitchCamera, ArrowRight, CheckCircle2 } from 'lucide-react';
import { useStore } from '../store';
import type { Product } from '../data';
import { Card } from '../components/ui';
import { cameraErrorMessage, passportIdFromQR, validateQRImage } from '../services/qr';
import { QRCamera } from '../services/qrCamera';
import { loadPublicCatalog } from '../services/publicPassports';

export default function QRScanner() {
  const { data } = useStore();
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Product | null>(null);
  const [preview, setPreview] = useState('');
  const [filename, setFilename] = useState('');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef(new QRCamera());
  const task = useRef(0);
  const imageURL = useRef('');
  const request = useRef<AbortController | null>(null);
  const cameraAvailable = typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

  useEffect(() => {
    const session = camera.current;
    const onVisibility = () => { if (document.hidden) { session.stop(); setCameraState('idle'); } };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      task.current++;
      session.stop();
      request.current?.abort();
      if (imageURL.current) URL.revokeObjectURL(imageURL.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  function stopCamera() {
    camera.current.stop();
    if (video.current) video.current.srcObject = null;
    setCameraState('idle');
  }

  async function resolveQR(text: string, currentTask: number) {
    const id = passportIdFromQR(text, window.location.origin, import.meta.env.VITE_PUBLIC_BASE_URL || localStorage.getItem('tt-qr-base') || undefined);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    let products = data.products;
    try {
      const catalog = await loadPublicCatalog(controller.signal);
      if (catalog) products = catalog.products;
    } catch {
      if (controller.signal.aborted) return;
      throw new Error('The passport could not be checked. Check your connection and scan again.');
    }
    if (currentTask !== task.current) return;
    const product = products.find(p => p.id === id);
    if (!product) throw new Error('No published passport was found for this label. Ask the maker to publish it, or try another QR code.');
    if (product.status !== 'Published') throw new Error('This passport has not been published yet. Ask the maker to publish it first.');
    setResult(product);
  }

  async function startCamera(nextFacing = facing) {
    if (!video.current) return;
    const currentTask = ++task.current;
    request.current?.abort();
    setError(''); setResult(null); setPreview(''); setFilename(''); setBusy(false);
    if (imageURL.current) { URL.revokeObjectURL(imageURL.current); imageURL.current = ''; }
    setCameraState('starting');
    try {
      const active = await camera.current.start(video.current, nextFacing, text => {
        setCameraState('idle');
        setBusy(true);
        resolveQR(text, currentTask).catch(err => {
          if (currentTask === task.current) setError(err instanceof Error ? err.message : 'This QR code could not be opened.');
        }).finally(() => { if (currentTask === task.current) setBusy(false); });
      });
      if (currentTask === task.current) setCameraState(active ? 'active' : 'idle');
    } catch (err) {
      if (currentTask === task.current) { setCameraState('idle'); setError(cameraErrorMessage(err)); }
    }
  }

  async function readImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // Allow choosing the same image after a failed attempt.
    if (!file) return;
    const currentTask = ++task.current;
    request.current?.abort();
    stopCamera(); setError(''); setResult(null); setPreview(''); setFilename('');
    if (imageURL.current) { URL.revokeObjectURL(imageURL.current); imageURL.current = ''; }
    setBusy(true);
    try {
      validateQRImage(file);
      const url = URL.createObjectURL(file);
      imageURL.current = url;
      const image = new Image();
      image.src = url;
      try { await image.decode(); }
      catch { throw new Error('This image could not be opened. Choose another photo or a JPG/PNG screenshot.'); }
      if (currentTask !== task.current) return;
      if (image.width * image.height > 40_000_000) throw new Error('This photo is too large to process. Crop around the QR code and try again.');
      setPreview(url); setFilename(file.name);
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      if (currentTask !== task.current) return;
      let text: string;
      try {
        const decoded = await new BrowserQRCodeReader().decodeFromImageElement(image);
        text = decoded.getText();
      } catch {
        throw new Error('No readable QR code was found. Choose a clear photo showing the whole QR code, or crop closer and try again.');
      }
      await resolveQR(text, currentTask);
    } catch (err) {
      if (currentTask === task.current) setError(err instanceof Error ? err.message : 'This image could not be read. Try a JPG or PNG screenshot.');
    } finally {
      if (currentTask === task.current) setBusy(false);
    }
  }

  return <main className="public-section qr-scanner-page">
    <div className="scanner-heading"><span className="eyebrow">SCAN A LABEL. FOLLOW THE STORY.</span><h1>Meet the story behind your textile.</h1><p>Point your camera at a Textile Trace QR label, or choose a QR photo or screenshot from your gallery.</p></div>
    <div className="scanner-layout">
      <Card className="scanner-main">
        <div className="scanner-viewfinder">
          <video ref={video} autoPlay muted playsInline aria-label="QR camera preview" hidden={cameraState === 'idle'} />
          {cameraState === 'idle' && !preview && <div className="scanner-placeholder"><ScanLine size={64} strokeWidth={1}/><h2>Your next discovery starts here.</h2><p>Keep the whole QR code inside the camera frame.</p></div>}
          {preview && <img className="scanner-image" src={preview} alt="Selected QR image" />}
          {cameraState !== 'idle' && <div className="scanner-frame" aria-hidden="true" />}
          <span className="scanner-status" role="status">{busy ? 'Reading your QR code…' : cameraState === 'starting' ? 'Waiting for camera access…' : cameraState === 'active' ? 'Looking for a QR code…' : filename || 'Camera is off'}</span>
        </div>
        <div className="scanner-controls">
          {cameraState === 'idle' ? <button className="button" disabled={!cameraAvailable || busy} onClick={() => startCamera()}><Camera size={18}/>Start camera</button> : <button className="button secondary" onClick={() => { task.current++; stopCamera(); }}><CameraOff size={18}/>Stop camera</button>}
          <button className="button secondary" disabled={busy || cameraState === 'starting'} onClick={() => { const next = facing === 'environment' ? 'user' : 'environment'; setFacing(next); if (cameraState === 'active') void startCamera(next); }}><SwitchCamera size={18}/>{facing === 'environment' ? 'Use front camera' : 'Use back camera'}</button>
        </div>
        {!cameraAvailable && <p className="notice">Live camera scanning needs HTTPS (or localhost on this computer) and a browser with camera support. You can still choose a QR image below.</p>}
        <div className="scanner-gallery"><ImagePlus size={26}/><div><h2>Already have a QR photo?</h2><p>Choose a photo or screenshot from your gallery. PNG, JPG or WebP · up to 12 MB.</p></div><button className="button secondary" disabled={busy} onClick={() => input.current?.click()}>Choose QR image</button><input ref={input} className="scanner-file" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Choose QR image from gallery" onChange={readImage}/></div>
        <p className="muted scanner-privacy">Your camera and selected image are processed on this device. Images are not uploaded or saved.</p>
        {error && <div role="alert" className="error scanner-feedback">{error}</div>}
        {result && <div className="scanner-result" role="status"><CheckCircle2 size={24}/><div><span className="eyebrow">PASSPORT FOUND</span><h2>{result.name}</h2><p>{result.sku} · {result.material} · {result.country}</p><Link className="button" to={`/passport/${result.id}`}>View product passport<ArrowRight size={17}/></Link></div></div>}
      </Card>
      <aside className="scanner-guide"><span className="eyebrow">THREE WAYS TO CONNECT</span><h2>A small code.<br/>A complete story.</h2>{[['01','Use your phone camera','Point your phone’s Camera app at a label, then tap the passport link.'],['02','Scan here','Start the camera, allow access, and hold the QR label steady. The back camera is selected first.'],['03','Choose from your gallery','Open a saved QR photo or screenshot. No camera permission needed.']].map(([number,title,copy]) => <div className="scanner-step" key={number}><span>{number}</span><div><h3>{title}</h3><p>{copy}</p></div></div>)}<Link className="text-link" to="/discover">Browse published passports<ArrowRight size={16}/></Link></aside>
    </div>
  </main>;
}
