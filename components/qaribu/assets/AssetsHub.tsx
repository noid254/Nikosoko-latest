import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRightLeft, BadgeCheck, ExternalLink, MapPin, MessageCircle, Printer, QrCode, X } from 'lucide-react';
import { markQaribuUsed } from '../../../services/qaribuPrefetch';
import * as api from '../../../services/assetsApi';

interface AssetsHubProps {
  // The code of an item page someone arrived from (a scanned sticker's "Message the owner" button), if any.
  startItemCode?: string | null;
  isAuthenticated: boolean;
  onSignIn: () => void;
  onBack: () => void;
}

type TabKey = 'mine' | 'add' | 'check' | 'nearby' | 'messages';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'mine', label: 'Mine' },
  { key: 'add', label: 'Add' },
  { key: 'check', label: 'Check' },
  { key: 'nearby', label: 'Nearby' },
  { key: 'messages', label: 'Messages' },
];

const EVENT_LABEL: Record<string, string> = {
  registered: 'Registered by you',
  claimed_from_receipt: 'Claimed from a receipt',
  transferred: 'Transferred',
  page_made_public: 'Page made public',
  page_made_private: 'Page made private',
  page_code_replaced: 'New QR code made',
  reported_lost: 'Marked lost',
  reported_found: 'Marked found',
  offered_for_hire: 'Offered to use or hire',
  hire_stopped: 'Stopped offering it',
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
const AssetsHub: React.FC<AssetsHubProps> = ({ startItemCode, isAuthenticated, onSignIn, onBack }) => {
  const [tab, setTab] = useState<TabKey>(startItemCode ? 'messages' : 'mine');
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
            {startItemCode && <p className="font-semibold text-neutral-900 mb-2">Sign in to message the owner of this item.</p>}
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
                  className={`flex-1 text-xs font-semibold py-2 rounded-md ${tab === t.key ? 'bg-white text-ink shadow' : 'text-neutral-600'}`}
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
            {tab === 'nearby' && <Nearby />}
            {tab === 'messages' && <Messages startItemCode={startItemCode ?? null} />}
          </>
        )}
      </div>

      {open && (
        <AssetDetail
          asset={open}
          onClose={() => setOpen(null)}
          onChanged={(a) => {
            setOpen(a);
            setAssets((prev) => (prev ?? []).map((x) => (x.id === a.id ? a : x)));
          }}
        />
      )}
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
          <div className="flex flex-col items-end gap-1">
            <Badge verified={a.verification === 'verified'} />
            {a.lost_at && <span className="text-2xs font-semibold bg-red-50 text-red-700 border border-red-200 rounded-full px-2 py-0.5">Lost</span>}
          </div>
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
  const [checked, setChecked] = useState('');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (serial.trim().length < 3 || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    const asked = serial;
    api
      .checkSerial(asked)
      .then((r) => {
        setChecked(asked);
        setResult(r);
      })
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
            {m.lost_at && (
              <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-2 text-xs">
                <p className="font-semibold">Reported lost by its owner on {day(m.lost_at)}.</p>
                {m.lost_note && <p className="mt-1">{m.lost_note}</p>}
                <p className="mt-1">Do not buy it. If you have found it, message the owner below.</p>
              </div>
            )}
            {!m.lost_at && <p className="text-xs">If the seller is not this owner, ask them to transfer it to you on Qaribu before you pay.</p>}
            <WriteToOwner target={{ serial: checked }} />
          </div>
        ))}
    </div>
  );
};

const AssetDetail: React.FC<{ asset: api.Asset; onClose: () => void; onChanged: (a: api.Asset) => void }> = ({ asset, onClose, onChanged }) => {
  const [history, setHistory] = useState<api.AssetEvent[] | null>(null);
  const [transfer, setTransfer] = useState<api.OpenTransfer | null | undefined>(undefined);
  const [error, setError] = useState('');

  const reload = () =>
    api
      .getAsset(asset.id)
      .then((r) => {
        setHistory(r.history);
        setTransfer(r.transfer ?? null);
      })
      .catch((err: Error) => setError(err.message));

  useEffect(() => {
    reload();
  }, [asset.id, asset.lost_at]);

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
        <LostOrFound asset={asset} onChanged={onChanged} />
        <ItemPage assetId={asset.id} />
        {!asset.lost_at && <HireOffer assetId={asset.id} kind={asset.kind} />}
        {!asset.lost_at && transfer !== undefined && <Handover assetId={asset.id} open={transfer} onChanged={reload} />}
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

// Lost and found. Only the owner marks it. While lost, the check and the item's page say so, with the note, and the item
// cannot be transferred.
const LostOrFound: React.FC<{ asset: api.Asset; onChanged: (a: api.Asset) => void }> = ({ asset, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = (p: Promise<{ asset: api.Asset }>) => {
    setBusy(true);
    setError('');
    p.then((r) => {
      onChanged(r.asset);
      setOpen(false);
      setNote('');
    })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  if (asset.lost_at)
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-2">
        <p className="text-sm font-semibold text-red-800 flex items-center gap-1"><AlertTriangle className="w-4 h-4" aria-hidden="true" /> Marked lost on {day(asset.lost_at)}</p>
        {asset.lost_note && <p className="text-sm text-red-800">{asset.lost_note}</p>}
        <p className="text-2xs text-red-700">Anyone who checks it or scans its sticker sees that it is lost and can message you. It cannot be transferred until you mark it found.</p>
        {error && <p className="text-red-600 text-sm">{error}</p>}
        <button type="button" disabled={busy} onClick={() => run(api.markFound(asset.id))} className="w-full bg-ink text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">
          {busy ? 'Saving…' : 'I have it back: mark as found'}
        </button>
      </div>
    );

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full border border-red-200 text-red-700 font-semibold py-2 rounded-lg text-sm">
        Report lost or stolen
      </button>
    );

  return (
    <div className="border border-red-200 rounded-xl p-3 space-y-2">
      <p className="text-sm font-semibold text-neutral-800">Report it lost</p>
      <textarea
        className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm"
        rows={2}
        maxLength={200}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional note for whoever finds it, e.g. Lost near Kenyatta Market on Monday"
      />
      <p className="text-2xs text-neutral-500">Leave out your phone number: finders message you in the app.</p>
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => run(api.markLost(asset.id, note))} className="flex-1 bg-red-600 text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">
          {busy ? 'Saving…' : 'Mark as lost'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="flex-1 border border-neutral-300 font-semibold py-2 rounded-lg text-sm">Cancel</button>
      </div>
    </div>
  );
};

// A message to an item's owner, by the serial someone checked or the code of the page they scanned.
const WriteToOwner: React.FC<{ target: { serial?: string; page?: string }; onSent?: () => void }> = ({ target, onSent }) => {
  const [open, setOpen] = useState(Boolean(target.page));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const send = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    api
      .messageOwner(target, text)
      .then(() => {
        setSent(true);
        setText('');
        onSent?.();
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  if (sent) return <p className="text-xs font-semibold text-brand-700">Sent. The owner's answer will appear under Messages.</p>;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1 text-xs font-semibold text-ink underline">
        <MessageCircle className="w-4 h-4" aria-hidden="true" /> Message the owner
      </button>
    );
  return (
    <div className="space-y-2 pt-1">
      <textarea
        className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm text-neutral-900 bg-white"
        rows={3}
        maxLength={1000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Say where you found it, or what you would like to know"
      />
      <p className="text-2xs text-neutral-500">The owner sees your name, not your phone number, and you do not see theirs.</p>
      {error && <p className="text-red-600 text-xs">{error}</p>}
      <button type="button" disabled={!text.trim() || busy} onClick={send} className="w-full bg-ink text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">
        {busy ? 'Sending…' : 'Send'}
      </button>
    </div>
  );
};

// Conversations about items, as owner or as writer, newest first, and the item someone arrived from by its sticker.
const Messages: React.FC<{ startItemCode: string | null }> = ({ startItemCode }) => {
  const [list, setList] = useState<api.Conversation[] | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [item, setItem] = useState<api.PageInfo | null>(null);
  const [itemError, setItemError] = useState('');

  const load = () => {
    setError('');
    api
      .getConversations()
      .then((r) => setList(r.conversations))
      .catch((err: Error) => setError(err.message));
  };

  useEffect(() => {
    load();
    if (startItemCode)
      api
        .getPageInfo(startItemCode)
        .then((r) => setItem(r.item))
        .catch((err: Error) => setItemError(err.message));
  }, [startItemCode]);

  return (
    <div className="space-y-3">
      {startItemCode && (
        <div className="bg-white rounded-2xl shadow-card p-4 space-y-2">
          {itemError && <p className="text-red-500 text-sm">{itemError}</p>}
          {!item && !itemError && <p className="text-sm text-neutral-500">Loading…</p>}
          {item && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-neutral-900">Message the owner: {item.label}</p>
                <Badge verified={item.verified} />
              </div>
              {item.owner && <p className="text-xs text-neutral-600">Owner: {item.owner}</p>}
              {item.lost_at && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-2 text-xs">
                  <p className="font-semibold">Reported lost by its owner on {day(item.lost_at)}.</p>
                  {item.lost_note && <p className="mt-1">{item.lost_note}</p>}
                </div>
              )}
              <WriteToOwner target={{ page: startItemCode }} onSent={load} />
            </>
          )}
        </div>
      )}

      {error && (
        <div className="text-center space-y-2">
          <p className="text-red-500 text-sm">{error}</p>
          <button onClick={load} className="text-sm font-semibold text-ink underline">Try again</button>
        </div>
      )}
      {!list && !error && <p className="text-center text-neutral-500">Loading…</p>}
      {list && list.length === 0 && !startItemCode && (
        <div className="bg-white rounded-2xl shadow-card p-6 text-center text-sm text-neutral-600">
          No messages yet. When someone checks one of your items or scans its sticker, they can write to you here, and you can write to the owner of an item you check.
        </div>
      )}
      {list?.map((c) => (
        <div key={c.id} className="bg-white rounded-2xl shadow-card">
          <button type="button" onClick={() => setOpenId(openId === c.id ? null : c.id)} className="w-full text-left p-4">
            <p className="text-2xs font-semibold uppercase tracking-wide text-neutral-500">{c.role === 'owner' ? 'About your item' : 'To the owner of'} · {c.item_label}</p>
            <p className="font-semibold text-neutral-900">{c.other}</p>
            <p className="text-xs text-neutral-600 truncate">{c.messages[c.messages.length - 1]?.text}</p>
            <p className="text-2xs text-neutral-400 mt-1">{day(c.last_at)}</p>
          </button>
          {openId === c.id && <Thread conversation={c} onSent={load} />}
        </div>
      ))}
    </div>
  );
};

const Thread: React.FC<{ conversation: api.Conversation; onSent: () => void }> = ({ conversation, onSent }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    api
      .replyTo(conversation.id, text)
      .then(() => {
        setText('');
        onSent();
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className="border-t border-neutral-100 p-4 space-y-2">
      {conversation.messages.map((m, i) => (
        <div key={i} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
          <p className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm whitespace-pre-line ${m.mine ? 'bg-ink text-white' : 'bg-neutral-100 text-neutral-900'}`}>{m.text}</p>
        </div>
      ))}
      <textarea className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write an answer" />
      {error && <p className="text-red-500 text-xs">{error}</p>}
      <button type="button" disabled={!text.trim() || busy} onClick={send} className="w-full bg-ink text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">
        {busy ? 'Sending…' : 'Send'}
      </button>
    </div>
  );
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const UNITS: { key: string; label: string }[] = [
  { key: 'hour', label: 'per hour' },
  { key: 'day', label: 'per day' },
  { key: 'job', label: 'per job' },
  { key: 'page', label: 'per page' },
];

// The phone's location, asked only when the person taps for it. It is rounded on the server and never shown to anyone.
const askLocation = (): Promise<{ lat: number; lng: number }> =>
  new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This phone cannot share its location.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => reject(new Error('Location was not shared. You can still name the area.')),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 },
    );
  });

// Offer an item to use or hire: its type, price, days and hours, and the area it is in.
const HireOffer: React.FC<{ assetId: string; kind: api.AssetKind }> = ({ assetId, kind }) => {
  const [offer, setOffer] = useState<api.HireOffer | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState(kind === 'electronics' ? 'printer' : 'drill');
  const [price, setPrice] = useState('');
  const [unit, setUnit] = useState('hour');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('17:00');
  const [area, setArea] = useState('');
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [note, setNote] = useState('');
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getHire(assetId)
      .then((r) => setOffer(r.offer))
      .catch((err: Error) => {
        setOffer(null);
        setError(err.message);
      });
  }, [assetId]);

  const startEdit = () => {
    if (offer) {
      setType(offer.type);
      setPrice(offer.price === null ? '' : String(offer.price));
      setUnit(offer.price_unit);
      setDays(offer.days);
      setFrom(offer.from);
      setTo(offer.to);
      setArea(offer.area);
      setNote(offer.note);
      setAvailable(offer.available);
    }
    setEditing(true);
  };

  const save = () => {
    setBusy(true);
    setError('');
    api
      .setHire(assetId, { type, price: price.trim() === '' ? null : Number(price), price_unit: unit, days, from, to, area, note, available, ...(here ?? {}) })
      .then((r) => {
        setOffer(r.offer);
        setEditing(false);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  const stop = () => {
    setBusy(true);
    setError('');
    api
      .stopHire(assetId)
      .then(() => {
        setOffer(null);
        setEditing(false);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  const field = 'w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm';
  if (offer === undefined) return null;

  if (!editing)
    return (
      <div className="border border-neutral-200 rounded-xl p-3 space-y-2">
        <p className="text-sm font-semibold text-neutral-800">Use or hire</p>
        {offer ? (
          <>
            <p className="text-sm text-neutral-700">{offer.type_label} · {offer.hours_text}</p>
            <p className="text-sm text-neutral-700">{offer.area}{offer.price !== null ? ` · KES ${offer.price.toLocaleString('en-KE')} per ${offer.price_unit}` : ' · price on request'}</p>
            {!offer.available && <p className="text-xs text-amber-700">Shown as not available at the moment.</p>}
            <button type="button" onClick={startEdit} className="w-full border border-neutral-300 rounded-lg py-2 text-sm font-semibold">Change the offer</button>
          </>
        ) : (
          <>
            <p className="text-xs text-neutral-600">Let people nearby find this item and ask to use or hire it, for example a printer Monday to Friday, 9 to 5.</p>
            <button type="button" onClick={startEdit} className="w-full bg-ink text-white rounded-lg py-2 text-sm font-semibold">Offer it to use or hire</button>
          </>
        )}
        {error && <p className="text-red-500 text-sm">{error}</p>}
      </div>
    );

  return (
    <div className="border border-neutral-200 rounded-xl p-3 space-y-3">
      <p className="text-sm font-semibold text-neutral-800">Offer it to use or hire</p>
      <label className="block">
        <span className="text-xs font-semibold text-neutral-700">What is it?</span>
        <select className={field} value={type} onChange={(e) => setType(e.target.value)}>
          {api.HIRE_TYPES.map((t) => (
            <option key={t.key} value={t.key}>{t.label}</option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-xs font-semibold text-neutral-700">Price (KES)</span>
          <input className={field} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Leave empty to ask" />
        </label>
        <label className="block">
          <span className="text-xs font-semibold text-neutral-700">Charged</span>
          <select className={field} value={unit} onChange={(e) => setUnit(e.target.value)}>
            {UNITS.map((u) => (
              <option key={u.key} value={u.key}>{u.label}</option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <span className="text-xs font-semibold text-neutral-700">Days</span>
        <div className="flex flex-wrap gap-1 mt-1">
          {DAYS.map((d, i) => (
            <button
              key={d}
              type="button"
              aria-pressed={days.includes(i)}
              onClick={() => setDays((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i].sort()))}
              className={`px-2 py-1 rounded-md text-xs font-semibold border ${days.includes(i) ? 'bg-ink text-white border-ink' : 'border-neutral-300 text-neutral-700'}`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-xs font-semibold text-neutral-700">Opens</span>
          <input type="time" className={field} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block">
          <span className="text-xs font-semibold text-neutral-700">Closes</span>
          <input type="time" className={field} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <label className="block">
        <span className="text-xs font-semibold text-neutral-700">Area</span>
        <input className={field} value={area} maxLength={60} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Kahawa West, near the stage" />
      </label>
      <button
        type="button"
        onClick={() =>
          askLocation()
            .then(setHere)
            .catch((err: Error) => setError(err.message))
        }
        className="flex items-center gap-1 text-xs font-semibold text-ink underline"
      >
        <MapPin className="w-4 h-4" aria-hidden="true" /> {here ? 'Location added (shown only as distance, to about 1 km)' : 'Add my location so people nearby find it'}
      </button>
      <label className="block">
        <span className="text-xs font-semibold text-neutral-700">Note</span>
        <input className={field} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. A4 and A3, bring your own paper" />
      </label>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" checked={available} onChange={(e) => setAvailable(e.target.checked)} /> Available now
      </label>
      {error && <p className="text-red-500 text-sm">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy || days.length === 0 || area.trim().length < 2} onClick={save} className="flex-1 bg-ink text-white rounded-lg py-2 text-sm font-semibold disabled:opacity-50">
          {busy ? 'Saving…' : 'Save offer'}
        </button>
        {offer ? (
          <button type="button" disabled={busy} onClick={stop} className="flex-1 border border-red-200 text-red-700 rounded-lg py-2 text-sm font-semibold">Stop offering</button>
        ) : (
          <button type="button" onClick={() => setEditing(false)} className="flex-1 border border-neutral-300 rounded-lg py-2 text-sm font-semibold">Cancel</button>
        )}
      </div>
    </div>
  );
};

// Tools and machines offered nearby, by type, nearest first.
const Nearby: React.FC = () => {
  const [type, setType] = useState('');
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [list, setList] = useState<api.NearbyOffer[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState<string | null>(null);

  const search = (where: { lat: number; lng: number } | null = here) => {
    setBusy(true);
    setError('');
    api
      .findNearby(type, where)
      .then((r) => setList(r.offers))
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    search();
  }, [type]);

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-2xl shadow-card p-4 space-y-2">
        <p className="text-sm text-neutral-700">Find a printer, 3D printer, drill, tractor or other machine people near you offer to use or hire.</p>
        <select className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All kinds</option>
          {api.HIRE_TYPES.map((t) => (
            <option key={t.key} value={t.key}>{t.label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() =>
            askLocation()
              .then((p) => {
                setHere(p);
                search(p);
              })
              .catch((err: Error) => setError(err.message))
          }
          className="flex items-center gap-1 text-xs font-semibold text-ink underline"
        >
          <MapPin className="w-4 h-4" aria-hidden="true" /> {here ? 'Sorted by distance from you' : 'Use my location to sort by distance'}
        </button>
      </div>
      {error && <p className="text-red-500 text-sm text-center">{error}</p>}
      {busy && !list && <p className="text-center text-neutral-500">Loading…</p>}
      {list && list.length === 0 && <div className="bg-white rounded-2xl shadow-card p-6 text-center text-sm text-neutral-600">Nothing offered yet for this kind. You can offer your own from its details in Mine.</div>}
      {list?.map((o, i) => (
        <div key={i} className="bg-white rounded-2xl shadow-card p-4 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-2xs font-semibold uppercase tracking-wide text-neutral-500">{o.type_label}</p>
              <p className="font-semibold text-neutral-900 truncate">{o.title}</p>
            </div>
            {o.distance_km !== null && <span className="text-xs font-semibold text-neutral-700 whitespace-nowrap">{o.distance_km} km</span>}
          </div>
          <p className="text-sm text-neutral-700">{o.area}{o.owner ? ` · ${o.owner}` : ''}</p>
          <p className="text-sm text-neutral-700">
            {o.hours_text} · {!o.available ? <span className="text-amber-700">not available now</span> : o.open_now ? <span className="text-brand-700 font-semibold">open now</span> : 'closed now'}
          </p>
          <p className="text-sm text-neutral-700">{o.price !== null ? `KES ${o.price.toLocaleString('en-KE')} per ${o.price_unit}` : 'Ask the owner for the price'}</p>
          {o.note && <p className="text-xs text-neutral-500">{o.note}</p>}
          {o.mine ? (
            <p className="text-xs text-neutral-500">This is your offer.</p>
          ) : (
            <div className="flex gap-3 pt-1">
              {o.page_link && (
                <a href={o.page_link} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-ink underline">View page</a>
              )}
              {o.page && writing !== o.page && (
                <button type="button" onClick={() => setWriting(o.page)} className="text-xs font-semibold text-ink underline">Message the owner</button>
              )}
            </div>
          )}
          {o.page && writing === o.page && <WriteToOwner target={{ page: o.page }} />}
        </div>
      ))}
    </div>
  );
};

// Selling or giving an item away. The owner types the new owner's phone and confirms with a code sent to their own phone.
// The new owner then accepts on their own link, with a code sent to theirs; only then does the item move, with its page
// and sticker. It lapses after 7 days, and the owner can cancel it before the new owner accepts.
const Handover: React.FC<{ assetId: string; open: api.OpenTransfer | null; onChanged: () => void }> = ({ assetId, open, onChanged }) => {
  const [starting, setStarting] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ link: string; sms: string; sms_link: string; whatsapp_link: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const run = <T,>(p: Promise<T>, then: (r: T) => void) => {
    setBusy(true);
    setError('');
    setNote('');
    p.then(then)
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  const field = 'w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm';
  const shareLinks = (l: { link?: string; sms_link?: string; whatsapp_link?: string }) => (
    <div className="grid grid-cols-2 gap-2">
      {l.sms_link && <a href={l.sms_link} className="text-center border border-neutral-300 rounded-lg py-2 text-sm font-semibold">Send by SMS</a>}
      {l.whatsapp_link && <a href={l.whatsapp_link} target="_blank" rel="noopener noreferrer" className="text-center border border-neutral-300 rounded-lg py-2 text-sm font-semibold">Send on WhatsApp</a>}
    </div>
  );

  const box = (body: React.ReactNode) => (
    <div className="border border-neutral-200 rounded-xl p-3 space-y-2">
      <p className="text-sm font-semibold text-neutral-800 flex items-center gap-1"><ArrowRightLeft className="w-4 h-4" aria-hidden="true" /> Sell or give it away</p>
      {body}
      {note && <p className="text-xs text-brand-700">{note}</p>}
      {error && <p className="text-red-500 text-sm">{error}</p>}
    </div>
  );

  if (sent)
    return box(
      <>
        <p className="text-sm text-neutral-700">{sent.sms === 'sent' ? 'We texted the new owner a link to accept it.' : 'Send the new owner this link so they can accept it.'} It lapses in 7 days.</p>
        {shareLinks(sent)}
        <button type="button" onClick={() => { setSent(null); onChanged(); }} className="w-full text-xs font-semibold underline">Done</button>
      </>,
    );

  if (open?.status === 'pending')
    return box(
      <>
        <p className="text-sm text-neutral-700">To the phone ending {open.buyer}. Enter the code we sent to your phone to send it.</p>
        <input className={`${field} tracking-widest text-center`} inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-digit code" />
        <button type="button" disabled={busy || code.length !== 6} onClick={() => run(api.confirmTransfer(open.id, code), (r) => { setCode(''); setSent(r); })} className="w-full bg-ink text-white rounded-lg py-2 text-sm font-semibold disabled:opacity-50">
          {busy ? 'Checking…' : 'Confirm and send'}
        </button>
        <div className="flex justify-between">
          <button type="button" disabled={busy} onClick={() => run(api.resendTransferCode(open.id), () => setNote('A new code is on its way.'))} className="text-xs font-semibold underline">Send the code again</button>
          <button type="button" disabled={busy} onClick={() => run(api.cancelTransfer(open.id), onChanged)} className="text-xs font-semibold text-red-700 underline">Cancel</button>
        </div>
      </>,
    );

  if (open?.status === 'in_progress')
    return box(
      <>
        <p className="text-sm text-neutral-700">Waiting for the phone ending {open.buyer} to accept, until {day(open.expires_at)}. The item stays yours until they do.</p>
        {shareLinks(open)}
        <button type="button" disabled={busy} onClick={() => run(api.cancelTransfer(open.id), onChanged)} className="w-full border border-red-200 text-red-700 rounded-lg py-2 text-sm font-semibold">Cancel the handover</button>
      </>,
    );

  if (!starting)
    return box(
      <>
        <p className="text-xs text-neutral-600">Hand it to a new owner by their phone number. They accept with a code on their phone, and the item, its history, page and sticker go to them.</p>
        <button type="button" onClick={() => setStarting(true)} className="w-full border border-neutral-300 rounded-lg py-2 text-sm font-semibold">Start a handover</button>
      </>,
    );

  return box(
    <>
      <label className="block">
        <span className="text-xs font-semibold text-neutral-700">New owner's phone number</span>
        <input className={field} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. 0712 345 678" />
      </label>
      <p className="text-2xs text-neutral-500">We send a code to your own phone first, to check it is you.</p>
      <div className="flex gap-2">
        <button type="button" disabled={busy || phone.replace(/\D/g, '').length < 9} onClick={() => run(api.startTransfer(assetId, phone), (r) => { setStarting(false); setPhone(''); if (!r.code_sent) setNote('A code was sent a moment ago; use that one or wait a few minutes.'); onChanged(); })} className="flex-1 bg-ink text-white rounded-lg py-2 text-sm font-semibold disabled:opacity-50">
          {busy ? 'Starting…' : 'Send me the code'}
        </button>
        <button type="button" onClick={() => setStarting(false)} className="flex-1 border border-neutral-300 rounded-lg py-2 text-sm font-semibold">Cancel</button>
      </div>
    </>,
  );
};

export default AssetsHub;
