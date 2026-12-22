// Client for the Qaribu asset ledger (architecture section 24 on the Qaribu platform), reached through the bridge at
// /api/qaribu like the documents. One owner per serial number or registration plate, and a history that cannot change.
import { ApiError } from './documentsApi';

const API_BASE_URL = '/api/qaribu';

const ERROR_TEXT: Record<string, string> = {
  too_many_attempts: 'Too many tries. Wait a few minutes and try again.',
  verification_required: 'Verify your Skill ID with KYC to register items.',
  sign_in_required: 'Please sign in again.',
};

const call = async (path: string, options: RequestInit = {}) => {
  const response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, cache: 'no-store', signal: AbortSignal.timeout(25000) }).catch((e: any) => {
    throw new ApiError(0, e?.name === 'TimeoutError' ? 'Qaribu is taking too long to answer. Check your connection and try again.' : 'Could not reach Nikosoko. Check your connection and try again.');
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.message || ERROR_TEXT[data.error] || data.error || `Something went wrong (${response.status}).`);
  return data;
};

// The kinds the ledger knows. A boda boda, a delivery van or a car is a vehicle, and its plate is its serial. A pet tag or
// a key holder has no serial of its own, so the app makes a code for it.
export type AssetKind = 'vehicle' | 'tool' | 'electronics' | 'pet' | 'keys' | 'other';

export const KINDS: { key: AssetKind; label: string; hint: string }[] = [
  { key: 'vehicle', label: 'Vehicle', hint: 'Motorbike, van, car, tuk-tuk' },
  { key: 'tool', label: 'Tool / machine', hint: 'Drill, welder, CNC, printer' },
  { key: 'electronics', label: 'Electronics', hint: 'Phone, laptop, TV' },
  { key: 'pet', label: 'Pet', hint: 'A tag on a collar' },
  { key: 'keys', label: 'Keys', hint: 'A key holder or tag' },
  { key: 'other', label: 'Other', hint: 'Anything else worth a page' },
];

export const kindLabel = (k: AssetKind): string => KINDS.find((x) => x.key === k)?.label ?? 'Other';

export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  make_model: string;
  year: string;
  serial: string; // a serial number, or a vehicle's plate without spaces
  notes: string;
  verification: 'unverified' | 'verified';
  source: 'self' | 'receipt';
  serial_is_code?: boolean; // the serial is a code the app made, for an item with none of its own
  page_public?: boolean;
  lost_at?: string | null; // set while the owner has marked it lost
  lost_note?: string;
  created_at: string;
}

// The item's own page: a link that is never its serial or IMEI, a sticker to print with its QR, and whether the page
// shows the item's details (public) or only that it has an owner (private).
export interface AssetPage {
  link: string;
  sticker: string;
  qr: string;
  public: boolean;
}

export interface AssetEvent {
  event: string; // registered, claimed_from_receipt, transferred, ...
  at: string;
  from: string; // 'you', or the last digits of a phone
  to: string;
  receipt_number: string;
  shop_name: string;
}

export interface AssetInput {
  kind: AssetKind;
  name: string;
  make_model?: string;
  year?: string;
  serial: string; // may be empty for anything but a vehicle: the app then makes a code
  notes?: string;
  consent_show_name: boolean; // the owner agrees their name or nickname is shown to people who check this item
}

export interface OwnershipCheck {
  registered: boolean;
  matches: { kind: AssetKind; name: string; verified: boolean; owner: string; since: string; lost_at?: string | null; lost_note?: string }[];
}

export const getMyAssets = (): Promise<{ assets: Asset[] }> => call('/assets');

export const registerAsset = (input: AssetInput): Promise<{ asset: Asset }> =>
  call('/assets', { method: 'POST', body: JSON.stringify(input) });

// A transfer the owner has started and not finished: waiting for their code (pending) or for the buyer (in_progress).
export interface OpenTransfer {
  id: string;
  status: 'pending' | 'in_progress';
  buyer: string; // the buyer's phone as its last digits
  expires_at: string;
  link?: string; // once the owner has confirmed: the buyer's link, and ways to send it again by hand
  message?: string;
  sms_link?: string;
  whatsapp_link?: string;
}

export const getAsset = (id: string): Promise<{ asset: Asset; history: AssetEvent[]; transfer: OpenTransfer | null }> => call(`/assets/${encodeURIComponent(id)}`);

// Before buying: is this serial number or plate registered, and to whom?
export const checkSerial = (serial: string): Promise<OwnershipCheck> => call(`/assets/check?serial=${encodeURIComponent(serial)}`);

export const getAssetPage = (id: string): Promise<{ page: AssetPage }> => call(`/assets/${encodeURIComponent(id)}/page`);

export const setAssetPagePublic = (id: string, isPublic: boolean): Promise<{ page: AssetPage }> =>
  call(`/assets/${encodeURIComponent(id)}/page`, { method: 'PUT', body: JSON.stringify({ public: isPublic }) });

// A new code: the old link and any sticker printed with it stop working at once.
export const newAssetPageCode = (id: string): Promise<{ page: AssetPage }> =>
  call(`/assets/${encodeURIComponent(id)}/page/new-code`, { method: 'POST' });

// Lost and found. Only the owner can mark an item; while it is lost it cannot change hands.
export const markLost = (id: string, note: string): Promise<{ asset: Asset }> =>
  call(`/assets/${encodeURIComponent(id)}/lost`, { method: 'POST', body: JSON.stringify({ note }) });

export const markFound = (id: string): Promise<{ asset: Asset }> => call(`/assets/${encodeURIComponent(id)}/found`, { method: 'POST' });

// Messages to an item's owner. Neither side is ever shown the other's phone number.
export interface PageInfo {
  kind: AssetKind;
  label: string;
  verified: boolean;
  owner: string;
  lost_at: string | null;
  lost_note: string;
}

export interface Conversation {
  id: string;
  role: 'owner' | 'writer';
  item_kind: AssetKind;
  item_label: string;
  other: string;
  last_at: string;
  messages: { mine: boolean; text: string; at: string }[];
}

export const getPageInfo = (code: string): Promise<{ item: PageInfo }> => call(`/assets/page-info?page=${encodeURIComponent(code)}`);

export const messageOwner = (target: { serial?: string; page?: string }, text: string): Promise<{ conversation_id: string }> =>
  call('/assets/message', { method: 'POST', body: JSON.stringify({ ...target, text }) });

export const getConversations = (): Promise<{ conversations: Conversation[] }> => call('/asset-messages');

export const replyTo = (conversationId: string, text: string): Promise<{ sent: boolean }> =>
  call(`/asset-messages/${encodeURIComponent(conversationId)}`, { method: 'POST', body: JSON.stringify({ text }) });

// Use or hire. The owner offers an item with its type, price, days and hours, and area; people nearby find it by type.
// Only the area and a point rounded to about a kilometre are kept, never the item's exact place.
export const HIRE_TYPES: { key: string; label: string }[] = [
  { key: 'printer', label: 'Printer' },
  { key: '3d_printer', label: '3D printer' },
  { key: 'photocopier', label: 'Photocopier' },
  { key: 'drill', label: 'Drill' },
  { key: 'welder', label: 'Welder' },
  { key: 'generator', label: 'Generator' },
  { key: 'sewing_machine', label: 'Sewing machine' },
  { key: 'projector', label: 'Projector' },
  { key: 'camera', label: 'Camera' },
  { key: 'tractor', label: 'Tractor' },
  { key: 'ladder', label: 'Ladder' },
  { key: 'other', label: 'Other' },
];

export interface HireOffer {
  type: string;
  type_label: string;
  title: string;
  price: number | null;
  price_unit: 'hour' | 'day' | 'job' | 'page';
  days: number[];
  from: string;
  to: string;
  hours_text: string;
  open_now: boolean;
  area: string;
  has_location: boolean;
  note: string;
  available: boolean;
}

export interface HireInput {
  type: string;
  price: number | null;
  price_unit: string;
  days: number[];
  from: string;
  to: string;
  area: string;
  lat?: number;
  lng?: number;
  note: string;
  available: boolean;
}

export interface NearbyOffer extends HireOffer {
  owner: string;
  distance_km: number | null;
  mine: boolean;
  page: string | null;
  page_link: string | null;
}

export const getHire = (id: string): Promise<{ offer: HireOffer | null }> => call(`/assets/${encodeURIComponent(id)}/hire`);

export const setHire = (id: string, input: HireInput): Promise<{ offer: HireOffer }> =>
  call(`/assets/${encodeURIComponent(id)}/hire`, { method: 'PUT', body: JSON.stringify(input) });

export const stopHire = (id: string): Promise<{ offer: null }> => call(`/assets/${encodeURIComponent(id)}/hire`, { method: 'DELETE' });

export const findNearby = (type: string, here: { lat: number; lng: number } | null): Promise<{ offers: NearbyOffer[] }> => {
  const q = new URLSearchParams();
  if (type) q.set('type', type);
  if (here) {
    q.set('lat', String(here.lat));
    q.set('lng', String(here.lng));
  }
  return call(`/hire/nearby?${q.toString()}`);
};

// Handing an item over (sell or give): the owner types the new owner's phone and confirms with a code sent to their own
// phone; the new owner then accepts on their own link with a code to theirs. Only then does the item move.
export const startTransfer = (id: string, buyerPhone: string): Promise<{ transfer: { id: string; status: string; buyer: string; expires_at: string }; code_sent: boolean }> =>
  call(`/assets/${encodeURIComponent(id)}/transfer`, { method: 'POST', body: JSON.stringify({ buyer_phone: buyerPhone }) });

export const resendTransferCode = (transferId: string): Promise<{ code_sent: boolean }> =>
  call(`/transfers/${encodeURIComponent(transferId)}/code`, { method: 'POST' });

export const confirmTransfer = (
  transferId: string,
  code: string,
): Promise<{ status: string; link: string; message: string; sms: 'sent' | 'failed' | 'not_configured'; sms_link: string; whatsapp_link: string }> =>
  call(`/transfers/${encodeURIComponent(transferId)}/confirm`, { method: 'POST', body: JSON.stringify({ code }) });

export const cancelTransfer = (transferId: string): Promise<{ status: string }> =>
  call(`/transfers/${encodeURIComponent(transferId)}/cancel`, { method: 'POST' });
