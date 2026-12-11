import React from 'react';
import { QrCode, ReceiptText, Store, MapPin } from 'lucide-react';
import type { CurrentPage } from '../types';

const Icons = {
  qaribu: <QrCode className="h-6 w-6" aria-hidden="true" />,
  invoice: <ReceiptText className="h-6 w-6" aria-hidden="true" />,
  market: <Store className="h-6 w-6" aria-hidden="true" />,
  places: <MapPin className="h-6 w-6" aria-hidden="true" />,
};

const TILES = [
  { key: 'qaribu', label: 'Qaribu', icon: Icons.qaribu, page: 'qaribu_gate' },
  { key: 'invoice', label: 'My Invoice', icon: Icons.invoice, page: 'my_invoice' },
  { key: 'places', label: 'Service Centers', icon: Icons.places, page: 'service_centers' },
  { key: 'market', label: 'Marketplace', icon: Icons.market, page: 'marketplace' },
] as const;

const HomeTiles: React.FC<{ onNavigate: (p: CurrentPage) => void }> = ({ onNavigate }) => {
  return (
    <div className="grid grid-cols-4 gap-2 pb-4">
      {TILES.map(t => (
        <button
          key={t.key}
          onClick={() => onNavigate(t.page as CurrentPage)}
          className="rounded-xl bg-black text-white py-2.5 px-1 flex flex-col items-center gap-1.5 active:scale-[0.97] transition cursor-pointer"
        >
          <span className="text-brand">{t.icon}</span>
          <span className="text-2xs font-bold leading-tight text-center">{t.label}</span>
        </button>
      ))}
    </div>
  );
};

export default HomeTiles;
