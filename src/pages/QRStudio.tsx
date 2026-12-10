import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import { Copy, Download, Leaf, Printer, ScanLine } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '../store';
import { Badge, ButtonLink, Card, Empty, Heading, SectionTitle } from '../components/ui';
import { publicCatalog } from '../services/publicPassports';

export default function QRStudio() {
  const { data } = useStore();
  const [params] = useSearchParams();
  const [id, setId] = useState(params.get('product') || data.products[0]?.id);
  const [color, setColor] = useState('#102d1e');
  const [base, setBase] = useState(() => import.meta.env?.VITE_PUBLIC_BASE_URL || localStorage.getItem('tt-qr-base') || window.location.origin);
  const [address, setAddress] = useState(base);
  const [addressError, setAddressError] = useState('');
  const [networkOrigin, setNetworkOrigin] = useState('');
  const [sharing, setSharing] = useState<'saving' | 'ready' | 'unavailable'>('saving');
  const label = useRef<HTMLDivElement>(null);
  const product = data.products.find(p => p.id === id);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const url = `${base.replace(/\/$/, '')}/passport/${encodeURIComponent(id || '')}`;
  const loopbackLabel = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(base);

  useEffect(() => {
    if (!isLocal) { setSharing('unavailable'); return; }
    const controller = new AbortController();
    setSharing('saving');
    fetch('/api/public-passports', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Textile-Publication': '1' },
      body: JSON.stringify(publicCatalog(data)), signal: controller.signal,
    }).then(response => { if (!controller.signal.aborted) setSharing(response.ok ? 'ready' : 'unavailable'); })
      .catch(() => { if (!controller.signal.aborted) setSharing('unavailable'); });
    return () => controller.abort();
  }, [data, isLocal]);

  useEffect(() => {
    if (!isLocal) return;
    const controller = new AbortController();
    fetch('/api/qr-network', { signal: controller.signal }).then(r => r.ok ? r.json() : null).then(value => {
      const origin = value?.origins?.[0];
      if (!origin || controller.signal.aborted) return;
      setNetworkOrigin(origin);
      if (!import.meta.env.VITE_PUBLIC_BASE_URL && !localStorage.getItem('tt-qr-base')) {
        setBase(origin); setAddress(origin);
        localStorage.setItem('tt-qr-base', origin);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [isLocal]);

  function useAddress(value: string) {
    try {
      const parsed = new URL(value.trim());
      if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error();
      setBase(parsed.origin); setAddress(parsed.origin); setAddressError('');
      localStorage.setItem('tt-qr-base', parsed.origin);
    } catch { setAddressError('Enter a website address such as https://your-website.com, without a page path.'); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(url); toast.success('Passport link copied'); }
    catch { toast.error('Could not copy automatically. Select and copy the passport link above.'); }
  }

  if (!product) return <Empty />;
  const published = product.status === 'Published';
  return <>
    <Heading title="A small code. A complete story." sub="Create a scannable connection between your garment and its digital passport." action={<ButtonLink to="/scan"><ScanLine size={17}/>Scan a QR code</ButtonLink>}/>
    <div className="qr-layout">
      <Card><div className="eyebrow">YOUR PASSPORT LABEL</div><div className="qr-label" ref={label}><Leaf size={35}/><h2>Textile Trace</h2><QRCodeCanvas value={url} size={240} level="H" marginSize={3} fgColor={color}/><h3>{product.name}</h3><small>{product.sku}</small><p>Scan to discover my story.</p><span className="eyebrow">TRACEABLE TEXTILES. TRUSTED STORIES.</span></div><div className="actions"><button className="button" disabled={!published || sharing === 'saving'} onClick={() => {
        const canvas = label.current?.querySelector('canvas');
        if (!canvas) return;
        const a = document.createElement('a'); a.download = `${product.sku}-QR.png`; a.href = canvas.toDataURL(); a.click();
      }}><Download size={16}/>Download PNG</button><button className="button secondary" disabled={!published || sharing === 'saving'} onClick={() => window.print()}><Printer size={16}/>Print label</button></div><p className="muted qr-help">Download the label, then open Scan QR to read it from your gallery. Or point your phone camera at the label.</p></Card>
      <Card><SectionTitle title="Make your product discoverable" sub="The QR code opens the public passport without a sign-in."/>
        <label>Select product<select value={id} onChange={e => setId(e.target.value)}>{data.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Label ink<select value={color} onChange={e => setColor(e.target.value)}><option value="#102d1e">Forest green</option><option value="#20231f">Charcoal</option><option value="#4e653a">Olive</option></select></label>
        <form onSubmit={e => { e.preventDefault(); useAddress(address); }}><label>Website address for your label<input type="url" required value={address} onChange={e => setAddress(e.target.value)} aria-describedby="qr-address-help"/></label><div className="actions"><button className="button secondary" type="submit">Use this address</button>{networkOrigin && <button className="text-link" type="button" onClick={() => useAddress(networkOrigin)}>Use Wi-Fi address</button>}</div><p className="muted qr-help" id="qr-address-help">{networkOrigin ? 'For a phone demo, connect both devices to the same Wi-Fi and keep this computer running. For access anywhere, use your hosted website address.' : 'For a phone demo, use an address your phone can reach. For access anywhere, use your hosted website address.'}</p></form>
        {addressError && <p className="error" role="alert">{addressError}</p>}
        <label>Public passport link<input readOnly value={url}/></label><button className="button secondary" onClick={copyLink}><Copy size={16}/>Copy link</button>
        <dl><dt>Passport status</dt><dd><Badge>{product.status}</Badge></dd><dt>Material</dt><dd>{product.material}</dd><dt>Origin</dt><dd>{product.country}</dd></dl>
        {!published && <div className="notice">Publish this passport before sharing its QR label.</div>}
        {loopbackLabel && <div className="notice">This label points to this computer only. Choose the Wi-Fi address or your hosted website before scanning it with a phone.</div>}
        {sharing === 'ready' && <p className="qr-sharing" role="status">Published passport details are ready on this demo server for other devices.</p>}
        {sharing === 'saving' && <p role="status" className="muted">Preparing published passport details…</p>}
        {sharing === 'unavailable' && <div className="notice">Shared passport storage is unavailable here. This browser still has local demo data; newly created products need a connected public passport server to appear on other devices.</div>}
        <ButtonLink to={`/passport/${id}`}>Open public passport</ButtonLink>
      </Card>
    </div>
  </>;
}
