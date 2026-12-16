import React, { useEffect, useState } from 'react';
import { Camera as CameraIcon, Printer, X } from 'lucide-react';
import * as api from '../../../services/visitorsApi';
import Camera from '../Camera';
import { fieldClass, primaryButton } from './shared';

// The premise's menu and a QR code for every table (Qaribu architecture section 30). For the owner and the manager.
// Guests scan the QR on their table and see the menu with the table's name at the top. Photos come from the camera only.

const EMPTY: api.MenuDishFields = { name: '', section: '', price: '', description: '', available: true };

const kes = (n: number) => `KES ${n.toLocaleString('en-US')}`;

const fieldsOf = (d: api.MenuDish): api.MenuDishFields => ({
  name: d.name,
  section: d.section,
  price: d.price === null ? '' : String(d.price),
  description: d.description,
  available: d.available,
});

// The dish form, for adding a new dish and for editing one.
const DishForm: React.FC<{
  initial: api.MenuDishFields;
  sections: string[];
  busy: boolean;
  submitLabel: string;
  onSubmit: (f: api.MenuDishFields) => Promise<boolean>;
  onCancel?: () => void;
  idPrefix: string;
}> = ({ initial, sections, busy, submitLabel, onSubmit, onCancel, idPrefix }) => {
  const [f, setF] = useState(initial);
  const set = (patch: Partial<api.MenuDishFields>) => setF({ ...f, ...patch });
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSubmit(f)) setF(initial);
      }}
      className="space-y-3"
    >
      <div>
        <label htmlFor={`${idPrefix}name`} className="block text-sm font-medium text-neutral-700">Dish</label>
        <input id={`${idPrefix}name`} required minLength={2} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Chicken stew with chapati" className={fieldClass} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}section`} className="block text-sm font-medium text-neutral-700">Section</label>
          <input id={`${idPrefix}section`} list={`${idPrefix}sections`} maxLength={40} value={f.section} onChange={(e) => set({ section: e.target.value })} placeholder="Mains" className={fieldClass} />
          <datalist id={`${idPrefix}sections`}>
            {sections.map((s) => <option key={s} value={s} />)}
          </datalist>
        </div>
        <div>
          <label htmlFor={`${idPrefix}price`} className="block text-sm font-medium text-neutral-700">Price (KES)</label>
          <input id={`${idPrefix}price`} inputMode="numeric" pattern="[0-9, ]*" maxLength={12} value={f.price} onChange={(e) => set({ price: e.target.value })} placeholder="650" className={fieldClass} />
        </div>
      </div>
      <div>
        <label htmlFor={`${idPrefix}desc`} className="block text-sm font-medium text-neutral-700">Description <span className="text-neutral-400">(optional)</span></label>
        <textarea id={`${idPrefix}desc`} rows={2} maxLength={300} value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="Served with kachumbari" className={`${fieldClass} resize-none`} />
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>{submitLabel}</button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="px-4 font-semibold rounded-lg border border-neutral-300 text-neutral-700">Cancel</button>
        )}
      </div>
    </form>
  );
};

const MenuTab: React.FC<{ premise: api.Membership }> = ({ premise }) => {
  const [menu, setMenu] = useState<api.MenuView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState('');
  const [confirmRemove, setConfirmRemove] = useState('');
  const [photoFor, setPhotoFor] = useState('');
  const [tableCount, setTableCount] = useState('10');
  const [tableName, setTableName] = useState('');

  const load = () =>
    api
      .getMenu(premise.slug)
      .then(setMenu)
      .catch((err: Error) => setError(err.message));

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [premise.slug]);

  if (!menu) return <p className="text-center text-neutral-500">{error || 'Loading…'}</p>;

  // Runs one change, shows its error if it fails, and reloads the menu so sections and order stay as the server keeps them.
  const run = async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const answer = await work();
      if (answer && typeof answer === 'object' && 'tables' in answer) setMenu(answer as api.MenuView);
      else await load();
      if (done) setNotice(done);
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  // The dishes in the order of the sections the server gives.
  const grouped = menu.sections.map((s) => ({ name: s, items: menu.items.filter((i) => i.section.toLowerCase() === s.toLowerCase()) }));

  return (
    <div className="space-y-4">
      {error && <p data-testid="menu-error" className="bg-red-50 text-red-700 text-sm rounded-lg p-3 text-center">{error}</p>}
      {notice && <p data-testid="menu-notice" className="bg-brand-50 text-brand-800 text-sm rounded-lg p-3 text-center">{notice}</p>}

      <section className="bg-white rounded-2xl shadow-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-neutral-600 uppercase tracking-wide">Add a dish</h2>
        <DishForm
          initial={EMPTY}
          sections={menu.sections}
          busy={busy}
          submitLabel="Add to the menu"
          idPrefix="new-"
          onSubmit={(f) => run(() => api.addMenuDish(premise.slug, f), `${f.name.trim()} is on the menu.`)}
        />
      </section>

      <section className="bg-white rounded-2xl shadow-card p-5 space-y-4">
        <h2 className="text-sm font-semibold text-neutral-600 uppercase tracking-wide">The menu ({menu.items.length})</h2>
        {menu.items.length === 0 && <p className="text-sm text-neutral-500">No dishes yet. Add the first one above. Guests see the menu as soon as it has a dish.</p>}
        {grouped.map((g) => (
          <div key={g.name} className="space-y-2">
            <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-wide">{g.name}</h3>
            {g.items.map((d) =>
              editing === d.id ? (
                <div key={d.id} className="border border-neutral-200 rounded-xl p-3">
                  <DishForm
                    initial={fieldsOf(d)}
                    sections={menu.sections}
                    busy={busy}
                    submitLabel="Save"
                    idPrefix={`e-${d.id}-`}
                    onCancel={() => setEditing('')}
                    onSubmit={async (f) => {
                      const ok = await run(() => api.updateMenuDish(premise.slug, d.id, f), 'Saved.');
                      if (ok) setEditing('');
                      return ok;
                    }}
                  />
                </div>
              ) : (
                <div key={d.id} className={`flex gap-3 border border-neutral-200 rounded-xl p-3 ${d.available ? '' : 'opacity-60'}`}>
                  <button type="button" disabled={busy} onClick={() => setPhotoFor(d.id)} aria-label={d.photo ? `Retake the photo of ${d.name}` : `Take a photo of ${d.name}`} className="w-16 h-16 flex-shrink-0 rounded-lg overflow-hidden bg-neutral-100 flex items-center justify-center">
                    {d.photo ? <img src={d.photo} alt="" className="w-full h-full object-cover" /> : <CameraIcon className="w-6 h-6 text-neutral-400" aria-hidden="true" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-ink leading-tight">{d.name}</p>
                    {d.description && <p className="text-xs text-neutral-500 mt-0.5">{d.description}</p>}
                    <p className="text-sm font-bold text-brand-800 mt-1">{d.price === null ? 'Ask for the price' : kes(d.price)}</p>
                    <div className="flex flex-wrap gap-2 mt-2">
                      <button type="button" disabled={busy} onClick={() => run(() => api.setMenuDishAvailable(premise.slug, d.id, !d.available))} className={`text-xs font-semibold rounded-full px-3 py-1 ${d.available ? 'bg-brand-100 text-brand-800' : 'bg-amber-100 text-amber-800'}`}>
                        {d.available ? 'Available' : 'Not available today'}
                      </button>
                      <button type="button" disabled={busy} onClick={() => setEditing(d.id)} className="text-xs font-semibold rounded-full px-3 py-1 bg-neutral-100 text-neutral-700">Edit</button>
                      {confirmRemove === d.id ? (
                        <button type="button" disabled={busy} onClick={() => run(() => api.removeMenuDish(premise.slug, d.id), `${d.name} is off the menu.`).then(() => setConfirmRemove(''))} className="text-xs font-bold rounded-full px-3 py-1 bg-red-600 text-white">Take off the menu</button>
                      ) : (
                        <button type="button" disabled={busy} onClick={() => setConfirmRemove(d.id)} className="text-xs font-semibold rounded-full px-3 py-1 bg-neutral-100 text-red-600">Remove</button>
                      )}
                    </div>
                  </div>
                </div>
              ),
            )}
          </div>
        ))}
        {menu.links && menu.items.length > 0 && (
          <a href={menu.links.menu} target="_blank" rel="noopener noreferrer" data-testid="view-menu" className="block text-center bg-ink text-white font-bold py-3 rounded-lg active-scale">
            See the menu as guests do
          </a>
        )}
      </section>

      <section className="bg-white rounded-2xl shadow-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-neutral-600 uppercase tracking-wide">Tables and their QR codes ({menu.tables.length})</h2>
        <p className="text-sm text-neutral-500">Each table gets its own QR code. A guest who scans it sees your menu with the table's name at the top.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const count = Number(tableCount);
            void run(() => api.addMenuTables(premise.slug, { count }), `${count} ${count === 1 ? 'table' : 'tables'} added.`);
          }}
          className="flex gap-2 items-end"
        >
          <div className="w-24">
            <label htmlFor="tableCount" className="block text-sm font-medium text-neutral-700">How many</label>
            <input id="tableCount" type="number" min={1} max={50} required value={tableCount} onChange={(e) => setTableCount(e.target.value)} className={fieldClass} />
          </div>
          <button type="submit" disabled={busy} className="flex-1 bg-brand text-ink font-bold py-3 rounded-lg active-scale">Add numbered tables</button>
        </form>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const name = tableName.trim();
            void run(() => api.addMenuTables(premise.slug, { name }), `${name} added.`).then((ok) => ok && setTableName(''));
          }}
          className="flex gap-2 items-end"
        >
          <div className="flex-1">
            <label htmlFor="tableName" className="block text-sm font-medium text-neutral-700">Or one by name</label>
            <input id="tableName" required maxLength={40} value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="Terrace 2" className={fieldClass} />
          </div>
          <button type="submit" disabled={busy} className="px-4 py-3 font-semibold rounded-lg border border-neutral-300 text-neutral-700">Add</button>
        </form>

        {menu.tables.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {menu.tables.map((t) => (
              <div key={t.id} className="relative border border-neutral-200 rounded-lg p-2 text-center">
                <a href={t.sticker} target="_blank" rel="noopener noreferrer" aria-label={`Print the QR code of ${t.name}`}>
                  <img src={t.qr} alt={`QR code of ${t.name}`} className="w-full aspect-square bg-white" />
                </a>
                <p className="text-xs font-semibold text-ink mt-1 truncate">{t.name}</p>
                {confirmRemove === t.id ? (
                  <button disabled={busy} onClick={() => run(() => api.removeMenuTable(premise.slug, t.id), `${t.name} removed. Its QR code no longer works.`).then(() => setConfirmRemove(''))} className="absolute inset-x-1 bottom-1 bg-red-600 text-white text-xs font-bold rounded py-1">Remove</button>
                ) : (
                  <button disabled={busy} onClick={() => setConfirmRemove(t.id)} aria-label={`Remove ${t.name}`} className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center"><X className="w-4 h-4" aria-hidden="true" /></button>
                )}
              </div>
            ))}
          </div>
        )}

        {menu.links && menu.tables.length > 0 && (
          <a href={menu.links.tables_sheet} target="_blank" rel="noopener noreferrer" data-testid="print-tables" className="flex items-center justify-center gap-2 bg-ink text-white font-bold py-3 rounded-lg active-scale">
            <Printer className="w-5 h-5" aria-hidden="true" /> Print all table QR codes
          </a>
        )}
      </section>

      {photoFor && (
        <Camera
          title="Photo of the dish"
          single
          onClose={() => setPhotoFor('')}
          onShot={async (photo) => {
            const saved = await api.uploadMenuDishPhoto(premise.slug, photoFor, photo);
            setMenu((m) => (m ? { ...m, items: m.items.map((i) => (i.id === saved.id ? saved : i)) } : m));
          }}
        />
      )}
    </div>
  );
};

export default MenuTab;
