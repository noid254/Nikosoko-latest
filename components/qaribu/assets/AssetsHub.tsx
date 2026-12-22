import React, { useEffect, useState } from 'react';
import { ArrowLeft, BadgeCheck, ExternalLink, Printer, QrCode, X } from 'lucide-react';
import { markQaribuUsed } from '../../../services/qaribuPrefetch';
import * as api from '../../../services/assetsApi';

interface AssetsHubProps {
  isAuthenticated: boolean;
  onSignIn: () => void;
  onBack: () => void;
}

type TabKey = 'mine' | 'add' | 'check';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'mine', label: 'My assets' },
  { key: 'add', label: 'Add' },
  { key: 'check', label: 'Check' },
];

const EVENT_LABEL: Record<string, string> = {
  registered: 'Registered by you',
  claimed_from_receipt: 'Claimed from a receipt',
  transferred: 'Transferred',
  page_made_public: 'Page made public',
  page_made_private: 'Page made private',
  page_code_replaced: 'New QR code made',
};

// What the serial is called for each kind of item.
const serialLabel = (a: { kind: api.AssetKind; serial_is_code?: boolean }) =>
  a.kind === 'vehicle' ? 'Registration plate' : a.serial_is_code ? 'Tag code' : 'Serial number';
const NO_SERIAL_NEEDED: api.AssetKind[] = ['pet', 'keys', 'tool', 'other'];

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' });

const Badge: React.FC<{ verified: boolean }> = ({ verified }) =>
  verified ? (
    <span className="text-2xs font-semibold bg-brand-50 text-brand-700 border border-brand-200 rounded-full px-2 py-0.5 inline-flex items-center gap-1"><BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" /> Verified</span>
  ) : (
    <span className="text-2xs font-semibold bg-neutral-100 text-neutral-600 border border-neutral-200 rounded-full px-2 py-0.5">Unverified</span>
  );

// The things a person owns, from the Qaribu asset ledger: phones, tools and machines by serial number, and vehicles
// (motorbikes, delivery vans, cars) by registration plate. One owner per serial, and a history that cannot be changed.
const AssetsHub: React.FC<AssetsHubProps> = ({ isAuthenticated, onSignIn, onBack }) => {
  const [tab, setTab] = useState<TabKey>('mine');
  const [assets, setAssets] = useState<api.Asset[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState<api.Asset | null>(null);

  const load = () => {
    setLoadError('');
    api
      .getMyAssets()
      .then((r) => setAssets(r.assets))
      .catch((err: Error) => setLoadError(err.message));
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    markQaribuUsed();
    load();
  }, [isAuthenticated]);

  return (
    <div className="min-h-screen bg-neutral-50">
      <div className="bg-ink text-white px-4 py-4 flex items-center">
        <button onClick={onBack} className="mr-3 flex items-center" aria-label="Back"><ArrowLeft className="w-5 h-5" aria-hidden="true" /></button>
        <h1 className="text-lg font-bold">My Assets</h1>
      </div>

      <div className="max-w-md mx-auto p-4 space-y-4">
        {!isAuthenticated && (
          <div className="bg-white rounded-2xl shadow-card p-6 text-center">
            <p className="text-neutral-700 mb-4">Sign in to register what you own (your motorbike, phone, tools, machines, even your pet's tag or your keys), give each one its own page and QR sticker, and check an item before you buy it.</p>
            <button onClick={onSignIn} className="w-full bg-brand text-ink font-bold py-2 px-4 rounded-lg active-scale">Sign in</button>
          </div>
        )}

        {isAuthenticated && (
          <>
            <div className="flex gap-1 bg-neutral-200 rounded-lg p-1" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={`flex-1 text-sm font-semibold py-2 rounded-md ${tab === t.key ? 'bg-white text-ink shadow' : 'text-neutral-600'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === 'mine' && (
              <MyAssets assets={assets} error={loadError} onOpen={setOpen} onAdd={() => setTab('add')} onRetry={load} />
            )}
            {tab === 'add' && (
              <AddAsset
                onAdded={(a) => {
                  setAssets((prev) => [a, ...(prev ?? [])]);
                  setTab('mine');
                }}
              />
            )}
            {tab === 'check' && <CheckSerial />}
          </>
        )}
      </div>

      {open && <AssetDetail asset={open} onClose={() => setOpen(null)} />}
    </div>
  );
};

const MyAssets: React.FC<{ assets: api.Asset[] | null; error: string; onOpen: (a: api.Asset) => void; onAdd: () => void; onRetry: () => void }> = ({ assets, error, onOpen, onAdd, onRetry }) => {
  if (error)
    return (
      <div className="text-center space-y-2">
        <p className="text-red-500 text-sm">{error}</p>
        <button onClick={onRetry} className="text-sm font-semibold text-ink underline">Try again</button>
      </div>
    );
  if (!assets) return <p className="text-center text-neutral-500">Loading…</p>;
  if (assets.length === 0)
    return (
      <div className="bg-white rounded-2xl shadow-card p-6 text-center space-y-3">
        <p className="font-semibold text-neutral-800">Nothing registered yet</p>
        <p className="text-sm text-neutral-600">Add your motorbike, delivery van, tools or phone. Each item is tied to you by its serial number or plate, so you can prove it is yours.</p>
        <button onClick={onAdd} className="w-full bg-brand text-ink font-bold py-2 px-4 rounded-lg active-scale">Add an asset</button>
      </div>
    );
  return (
    <div className="space-y-2">
      <p className="text-xs text-neutral-500">Items registered to you. Tap one to see its history.</p>
      {assets.map((a) => (
        <button key={a.id} onClick={() => onOpen(a)} className="w-full text-left bg-white rounded-2xl shadow-card p-4 flex items-start justify-between gap-3 active-scale">
          <div className="min-w-0">
            <p className="text-2xs font-semibold uppercase tracking-wide text-neutral-500">{api.kindLabel(a.kind)}</p>
            <p className="font-semibold text-neutral-900 truncate">{a.name}</p>
            {(a.make_model || a.year) && <p className="text-xs text-neutral-600 truncate">{[a.make_model, a.year].filter(Boolean).join(' · ')}</p>}
            <p className="text-xs text-neutral-500 font-mono mt-1">{a.kind === 'vehicle' ? 'Plate ' : a.serial_is_code ? 'Code ' : 'SN '}{a.serial}</p>
          </div>
          <Badge verified={a.verification === 'verified'} />
        </button>
      ))}
    </div>
  );
};

const AddAsset: React.FC<{ onAdded: (a: api.Asset) => void }> = ({ onAdded }) => {
  const [kind, setKind] = useState<api.AssetKind>('vehicle');
  const [name, setName] = useState('');
  const [makeModel, setMakeModel] = useState('');
  const [year, setYear] = useState('');
  const [serial, setSerial] = useState('');
  const [notes, setNotes] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isVehicle = kind === 'vehicle';
  // A pet tag, a key holder or an item with no serial may leave it empty, and the app makes a code for it.
  const serialOptional = NO_SERIAL_NEEDED.includes(kind);
  const serialOk = serial.trim().length >= 3 || (serialOptional && serial.trim() === '');
  const ready = name.trim().length >= 2 && serialOk && consent && !busy;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    api
      .registerAsset({ kind, name, make_model: makeModel, year, serial, notes, consent_show_name: consent })
      .then((r) => onAdded(r.asset))
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  const field = 'w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink';

  return (
    <form onSubmit={submit} className="bg-white rounded-2xl shadow-card p-4 space-y-3">
      <div>
        <p className="text-sm font-semibold text-neutral-800 mb-2">What is it?</p>
        <div className="grid grid-cols-2 gap-2">
          {api.KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              aria-pressed={kind === k.key}
              onClick={() => setKind(k.key)}
              className={`text-left rounded-lg border p-2 ${kind === k.key ? 'border-ink bg-ink text-white' : 'border-neutral-200 text-neutral-700'}`}
            >
              <span className="block text-sm font-semibold">{k.label}</span>
              <span className={`block text-2xs ${kind === k.key ? 'text-white/80' : 'text-neutral-500'}`}>{k.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <label className="block">
        <span className="text-sm font-semibold text-neutral-800">Name</span>
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={isVehicle ? 'e.g. Delivery van' : kind === 'pet' ? 'e.g. Simba' : kind === 'keys' ? 'e.g. House keys' : 'e.g. Hammer drill'} />
      </label>

      <label className="block">
        <span className="text-sm font-semibold text-neutral-800">{isVehicle ? 'Registration plate' : kind === 'electronics' ? 'Serial number or IMEI' : 'Serial number'}{serialOptional && <span className="font-normal text-neutral-500"> (optional)</span>}</span>
        <input className={`${field} font-mono uppercase`} value={serial} onChange={(e) => setSerial(e.target.value)} maxLength={48} placeholder={isVehicle ? 'e.g. KMFA 123B' : kind === 'electronics' ? 'Dial *#06# on a phone to see its IMEI' : 'As printed on the item'} />
        {serialOptional && <span className="block text-2xs text-neutral-500 mt-1">No number on it? Leave this empty and we will make a code for its tag.</span>}
      </label>

      <div className="grid grid-cols-3 gap-2">
        <label className="block col-span-2">
          <span className="text-sm font-semibold text-neutral-800">Make and model</span>
          <input className={field} value={makeModel} onChange={(e) => setMakeModel(e.target.value)} maxLength={80} placeholder={isVehicle ? 'e.g. Toyota Probox' : 'Optional'} />
        </label>
        <label className="block">
          <span className="text-sm font-semibold text-neutral-800">Year</span>
          <input className={field} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="2021" />
        </label>
      </div>

      <label className="block">
        <span className="text-sm font-semibold text-neutral-800">Notes</span>
        <textarea className={field} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="Optional: colour, chassis number, where you bought it" />
      </label>

      <label className="flex items-start gap-2 text-sm text-neutral-700">
        <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>Show my name or nickname to people who check this {isVehicle ? 'plate' : serialOptional && !serial.trim() ? 'item' : 'serial number'}, so they know it is mine.</span>
      </label>

      {error && <p className="text-red-500 text-sm">{error}</p>}

      <button type="submit" disabled={!ready} className="w-full bg-brand text-ink font-bold py-2 px-4 rounded-lg active-scale disabled:opacity-50">
        {busy ? 'Registering…' : 'Register'}
      </button>
      <p className="text-2xs text-neutral-500">Items you add yourself show as unverified. Items claimed from a Qaribu receipt with their serial number get the tick.</p>
    </form>
  );
};

const CheckSerial: React.FC = () => {
  const [serial, setSerial] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<api.OwnershipCheck | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (serial.trim().length < 3 || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    api
      .checkSerial(serial)
      .then(setResult)
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="bg-white rounded-2xl shadow-card p-4 space-y-3">
        <p className="text-sm text-neutral-700">Buying a used motorbike, phone or machine, or found something with a tag? Check its serial number, IMEI, plate or tag code.</p>
        <input
          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-ink"
          value={serial}
          onChange={(e) => setSerial(e.target.value)}
          maxLength={48}
          placeholder="Serial, IMEI, plate or tag code"
        />
        <button type="submit" disabled={serial.trim().length < 3 || busy} className="w-full bg-ink text-white font-bold py-2 px-4 rounded-lg active-scale disabled:opacity-50">
          {busy ? 'Checking…' : 'Check'}
        </button>
      </form>
      {error && <p className="text-red-500 text-sm text-center">{error}</p>}
      {result && !result.registered && (
        <div className="bg-white rounded-2xl shadow-card p-4 text-sm text-neutral-700">
          <p className="font-semibold text-neutral-900">Not registered on Qaribu</p>
          <p className="mt-1">Nobody has registered this item. Ask the seller for a Qaribu receipt with the serial number, so it comes to you with the tick.</p>
        </div>
      )}
      {result?.registered &&
        result.matches.map((m, i) => (
          <div key={i} className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">Registered: {m.name}</p>
              <Badge verified={m.verified} />
            </div>
            <p>{api.kindLabel(m.kind)} · registered since {day(m.since)}</p>
            <p>Owner: {m.owner || 'not shown'}</p>
            <p className="text-xs">If the seller is not this owner, ask them to transfer it to you on Qaribu before you pay.</p>
          </div>
        ))}
    </div>
  );
};

const AssetDetail: React.FC<{ asset: api.Asset; onClose: () => void }> = ({ asset, onClose }) => {
  const [history, setHistory] = useState<api.AssetEvent[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getAsset(asset.id)
      .then((r) => setHistory(r.history))
      .catch((err: Error) => setError(err.message));
  }, [asset.id]);

  const who = (e: api.AssetEvent) => {
    if (e.event === 'claimed_from_receipt') return [e.shop_name, e.receipt_number && `receipt ${e.receipt_number}`].filter(Boolean).join(', ');
    if (e.event === 'transferred') return `From ${e.from || '—'} to ${e.to || '—'}`;
    return '';
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-semibold uppercase tracking-wide text-neutral-500">{api.kindLabel(asset.kind)}</p>
            <h2 className="text-lg font-bold text-neutral-900">{asset.name}</h2>
            {(asset.make_model || asset.year) && <p className="text-sm text-neutral-600">{[asset.make_model, asset.year].filter(Boolean).join(' · ')}</p>}
          </div>
          <button onClick={onClose} className="text-neutral-500 hover:text-neutral-900" aria-label="Close"><X className="w-5 h-5" aria-hidden="true" /></button>
        </div>
        <div className="bg-neutral-50 rounded-lg p-3 flex items-center justify-between">
          <div>
            <p className="text-2xs text-neutral-500">{serialLabel(asset)}</p>
            <p className="font-mono font-semibold text-neutral-900">{asset.serial}</p>
          </div>
          <Badge verified={asset.verification === 'verified'} />
        </div>
        {asset.notes && <p className="text-sm text-neutral-700">{asset.notes}</p>}
        <ItemPage assetId={asset.id} />
        <div>
          <p className="text-sm font-semibold text-neutral-800 mb-2">History</p>
          {error && <p className="text-red-500 text-sm">{error}</p>}
          {!history && !error && <p className="text-sm text-neutral-500">Loading…</p>}
          {history && (
            <ol className="space-y-2">
              {history.map((e, i) => (
                <li key={i} className="border-l-2 border-neutral-200 pl-3">
                  <p className="text-sm font-medium text-neutral-900">{EVENT_LABEL[e.event] ?? e.event.replace(/_/g, ' ')}</p>
                  <p className="text-xs text-neutral-500">{day(e.at)}{who(e) ? ` · ${who(e)}` : ''}</p>
                </li>
              ))}
            </ol>
          )}
          <p className="text-2xs text-neutral-500 mt-3">The history cannot be edited or deleted.</p>
        </div>
      </div>
    </div>
  );
};

// The item's own page and its QR sticker. The link is a random code, never the serial or IMEI. A private page shows only
// what kind of item it is and that it has an owner; a public one adds the details and the owner's chosen name.
const ItemPage: React.FC<{ assetId: string }> = ({ assetId }) => {
  const [page, setPage] = useState<api.AssetPage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getAssetPage(assetId)
      .then((r) => setPage(r.page))
      .catch((err: Error) => setError(err.message));
  }, [assetId]);

  const run = (p: Promise<{ page: api.AssetPage }>) => {
    setBusy(true);
    setError('');
    p.then((r) => setPage(r.page))
      .catch((err: Error) => setError(err.message))
      .finally(() => {
        setBusy(false);
        setConfirmNew(false);
      });
  };

  const copy = () => {
    if (!page) return;
    navigator.clipboard?.writeText(page.link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => undefined);
  };

  return (
    <div className="border border-neutral-200 rounded-xl p-3 space-y-3">
      <div className="flex items-center gap-2">
        <QrCode className="w-4 h-4 text-neutral-700" aria-hidden="true" />
        <p className="text-sm font-semibold text-neutral-800">Item page and QR sticker</p>
      </div>
      {error && <p className="text-red-500 text-sm">{error}</p>}
      {!page && !error && <p className="text-sm text-neutral-500">Loading…</p>}
      {page && (
        <>
          <button type="button" onClick={copy} className="w-full text-left bg-neutral-50 rounded-lg px-3 py-2 text-xs font-mono text-neutral-700 break-all">
            {copied ? 'Link copied' : page.link}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <a href={page.link} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1 border border-neutral-300 rounded-lg py-2 text-sm font-semibold text-neutral-800">
              <ExternalLink className="w-4 h-4" aria-hidden="true" /> Open page
            </a>
            <a href={page.sticker} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1 bg-ink text-white rounded-lg py-2 text-sm font-semibold">
              <Printer className="w-4 h-4" aria-hidden="true" /> Print sticker
            </a>
          </div>
          <label className="flex items-start gap-2 text-sm text-neutral-700">
            <input type="checkbox" className="mt-1" checked={page.public} disabled={busy} onChange={(e) => run(api.setAssetPagePublic(assetId, e.target.checked))} />
            <span>
              Show the item's details on its page
              <span className="block text-2xs text-neutral-500">{page.public ? 'Anyone who scans it sees the name, model, notes and your chosen name.' : 'Private: people who scan it only see what kind of item it is and that it has an owner.'} The serial, IMEI and your phone number are never shown.</span>
            </span>
          </label>
          {!confirmNew ? (
            <button type="button" onClick={() => setConfirmNew(true)} className="text-xs font-semibold text-neutral-600 underline">Sticker lost or stolen? Make a new QR code</button>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p className="text-xs text-amber-900">The old link and any sticker printed with it will stop working at once. You will need to print a new sticker.</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => run(api.newAssetPageCode(assetId))} className="flex-1 bg-ink text-white rounded-lg py-1.5 text-xs font-semibold disabled:opacity-50">Make a new code</button>
                <button type="button" onClick={() => setConfirmNew(false)} className="flex-1 border border-neutral-300 rounded-lg py-1.5 text-xs font-semibold">Keep the old one</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default AssetsHub;
