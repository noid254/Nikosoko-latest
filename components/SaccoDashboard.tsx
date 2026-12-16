import React, { useState, useEffect } from 'react';
import { ArrowLeft, Building2, Users, GraduationCap, Pencil, Scale, Plus, Hourglass, Check, X, Save, Copy } from 'lucide-react';
import type { ServiceProvider, RatingDispute, ReferralCode, OrgOffering } from '../types';
import {
  ensureReferralCodes, getPendingSaccoRequests, decideSaccoRequest, getOrgMembers, removeOrgMember,
  type PendingSaccoRequest, type OrgMember,
} from '../services/api';

// The console of one organisation: a sacco, a college, a training centre, an examining body or a business.
// It only ever shows the signed-in organisation's own data. Members join by entering the organisation's code (or a
// course's code) and wait here until the organisation confirms them; the server is the only place that marks anyone
// verified, so nothing on this page can make someone a member on its own.

interface SaccoDashboardProps {
  currentUser: ServiceProvider | null;
  providers: ServiceProvider[];
  onBack: () => void;
  onUpdateProvider: (provider: ServiceProvider) => void | Promise<void>;
  onApproveSaccoMember: (orgId: string, userId: string) => void;
  onRejectSaccoMember: (orgId: string, userId: string) => void;
  onResolveDispute: (saccoId: string, disputeId: string, action: 'resolve' | 'dismiss') => void;
}

type Tab = 'members' | 'courses' | 'profile' | 'disputes';

const input = 'w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-sm text-black placeholder-neutral-400 focus:outline-none focus:border-black focus:ring-1 focus:ring-black';
const card = 'bg-white rounded-2xl border border-neutral-200 p-5';

const Label: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="block text-sm font-semibold text-neutral-900 mb-1.5">{children}</span>
);

const SaccoDashboard: React.FC<SaccoDashboardProps> = ({
  currentUser,
  onBack,
  onUpdateProvider,
  onApproveSaccoMember,
  onRejectSaccoMember,
  onResolveDispute,
}) => {
  const org = currentUser && currentUser.accountType === 'organization' ? currentUser : null;
  const [activeTab, setActiveTab] = useState<Tab>('members');

  // Codes: one for the organisation, one for each course it lists.
  const offerings: OrgOffering[] = org?.offerings || [];
  const saveOfferings = (next: OrgOffering[]) => { if (org) void onUpdateProvider({ ...org, offerings: next }); };
  const [codes, setCodes] = useState<ReferralCode[]>([]);
  const [copied, setCopied] = useState('');
  const courseKey = offerings.filter(o => o.type === 'Course').map(o => `${o.id}:${o.title}`).join('|');
  useEffect(() => {
    if (!org?.id) return;
    const courses = offerings.filter(o => o.type === 'Course').map(o => ({ id: o.id, title: o.title }));
    ensureReferralCodes(org.id, courses).then(setCodes);
  }, [org?.id, courseKey]);
  const copyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(code);
    setTimeout(() => setCopied(''), 1500);
  };
  const orgCode = codes.find(c => c.kind === 'organization');
  const codeForCourse = (id: string) => codes.find(c => c.kind === 'course' && c.itemId === id);
  const approved = Boolean((org as any)?.orgApproved) || codes.length > 0;

  // Requests and members come from the server, so they are this organisation's own and survive a reload.
  const [pending, setPending] = useState<PendingSaccoRequest[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const reload = async () => {
    if (!org?.id) return;
    const [p, m] = await Promise.all([getPendingSaccoRequests(org.id), getOrgMembers(org.id)]);
    setPending(p);
    setMembers(m);
  };
  useEffect(() => { void reload(); }, [org?.id]);

  const decide = async (userId: string, decision: 'approve' | 'reject') => {
    if (!org) return;
    setBusyId(userId); setError('');
    const r = await decideSaccoRequest(userId, decision);
    setBusyId('');
    if ('error' in r) { setError(r.error); return; }
    if (decision === 'approve') onApproveSaccoMember(org.id, userId);
    else onRejectSaccoMember(org.id, userId);
    await reload();
  };

  const remove = async (m: OrgMember) => {
    if (!confirm(`Remove ${m.userName} from ${org?.name}? Their profile will no longer show that you verified them.`)) return;
    setBusyId(m.userId); setError('');
    const r = await removeOrgMember(m.userId);
    setBusyId('');
    if ('error' in r) { setError(r.error); return; }
    await reload();
  };

  // New course, service or equipment hire.
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<OrgOffering['type']>('Course');
  const [newPrice, setNewPrice] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const addOffering = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    saveOfferings([{ id: `off_${Date.now()}`, title: newTitle.trim(), type: newType, price: newPrice.trim(), description: newDesc.trim(), published: true }, ...offerings]);
    setNewTitle(''); setNewPrice(''); setNewDesc('');
  };

  // Public profile.
  const [name, setName] = useState(org?.name || '');
  const [regNo, setRegNo] = useState(org?.saccoDetails?.registrationNo || '');
  const [location, setLocation] = useState(org?.saccoDetails?.location || org?.location || '');
  const [contactPhone, setContactPhone] = useState(org?.saccoDetails?.contactPhone || org?.phone || '');
  const [description, setDescription] = useState(org?.saccoDetails?.description || org?.about || '');
  const [rules, setRules] = useState(org?.saccoDetails?.rulesAndBenefits || '');
  const [saved, setSaved] = useState('');
  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!org) return;
    try {
      await onUpdateProvider({
        ...org,
        name, phone: contactPhone, location, about: description,
        saccoDetails: { ...(org.saccoDetails || {}), registrationNo: regNo, location, contactPhone, description, rulesAndBenefits: rules, totalMembers: members.length },
      });
      setSaved('Saved. Your public profile shows these details now.');
    } catch {
      setSaved('That did not save. Check your connection and try again.');
    }
    setTimeout(() => setSaved(''), 4000);
  };

  const disputes: RatingDispute[] = org?.ratingDisputes || [];

  if (!org) {
    return (
      <div className="min-h-screen bg-neutral-50 p-6">
        <button onClick={onBack} className="flex items-center gap-1 text-sm font-semibold text-black mb-6"><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back</button>
        <div className={card}>
          <h1 className="text-lg font-bold text-black">Organisation console</h1>
          <p className="text-sm text-neutral-600 mt-1">This page is for organisation accounts: saccos, colleges, training centres, examining bodies and businesses. Register your organisation to use it.</p>
        </div>
      </div>
    );
  }

  const tabs: { id: Tab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'members', label: 'Members', icon: <Users className="w-4 h-4" aria-hidden="true" />, count: pending.length || undefined },
    { id: 'courses', label: 'Codes and courses', icon: <GraduationCap className="w-4 h-4" aria-hidden="true" /> },
    { id: 'profile', label: 'Public profile', icon: <Pencil className="w-4 h-4" aria-hidden="true" /> },
    { id: 'disputes', label: 'Disputes', icon: <Scale className="w-4 h-4" aria-hidden="true" />, count: disputes.filter(d => d.status === 'Pending').length || undefined },
  ];

  return (
    <div className="min-h-screen bg-neutral-50 font-sans pb-20">
      <div className="bg-white border-b border-neutral-200 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto px-4 pt-4">
          <button onClick={onBack} className="flex items-center gap-1 text-sm font-semibold text-neutral-700 hover:text-black">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back
          </button>
          <div className="flex items-center gap-3 mt-3">
            {org.avatarUrl
              ? <img src={org.avatarUrl} alt="" className="w-12 h-12 rounded-xl object-cover border border-neutral-200" />
              : <span className="w-12 h-12 rounded-xl bg-neutral-100 flex items-center justify-center"><Building2 className="w-6 h-6 text-neutral-700" aria-hidden="true" /></span>}
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-black truncate">{org.name}</h1>
              <p className="text-sm text-neutral-500">
                {approved ? 'Approved by NikoSoko' : 'Waiting for NikoSoko to approve your organisation'} · {members.length} verified {members.length === 1 ? 'member' : 'members'}
              </p>
            </div>
          </div>
          <nav className="flex gap-1 mt-4 overflow-x-auto" aria-label="Console sections">
            {tabs.map(t => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm font-semibold border-b-2 ${activeTab === t.id ? 'border-black text-black' : 'border-transparent text-neutral-500 hover:text-black'}`}
              >
                {t.icon} {t.label}
                {t.count ? <span className="ml-0.5 rounded-full bg-amber-500 text-white text-2xs font-bold px-1.5 py-0.5">{t.count}</span> : null}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className="max-w-3xl mx-auto p-4 space-y-4">
        {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

        {activeTab === 'members' && (
          <>
            <div className={card}>
              <h2 className="text-base font-bold text-black">Your code</h2>
              <p className="text-sm text-neutral-600 mt-1">
                Give this code to your students, graduates or members. When they enter it on NikoSoko, they appear below, and they get the Verified badge only after you confirm them.
              </p>
              <div className="flex items-center justify-between gap-3 mt-3 rounded-xl bg-neutral-100 px-4 py-3">
                <span className="font-mono text-xl font-bold tracking-widest text-black">{orgCode?.code || (approved ? 'Making your code…' : 'After approval')}</span>
                {orgCode && (
                  <button onClick={() => copyCode(orgCode.code)} className="inline-flex items-center gap-1 rounded-full bg-black text-white text-sm font-semibold px-3 py-1.5">
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" /> {copied === orgCode.code ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>
            </div>

            <div className={card}>
              <h2 className="text-base font-bold text-black flex items-center gap-1.5"><Hourglass className="w-4 h-4" aria-hidden="true" /> Waiting for you ({pending.length})</h2>
              <p className="text-sm text-neutral-600 mt-1">Only confirm people you know studied, trained or work with you.</p>
              {pending.length === 0 ? (
                <p className="text-sm text-neutral-400 mt-4">Nobody is waiting.</p>
              ) : (
                <ul className="mt-3 divide-y divide-neutral-100">
                  {pending.map(req => {
                    const course = codes.find(c => c.code === req.code && c.kind === 'course')?.label;
                    return (
                      <li key={req.userId} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-black truncate">{req.userName || 'Member'}</p>
                          <p className="text-xs text-neutral-500">{req.userPhone || 'Phone hidden'}{course ? ` · ${course}` : ''} · asked {new Date(req.createdAt).toLocaleDateString()}</p>
                        </div>
                        <div className="flex gap-2 shrink-0">
                          <button disabled={busyId === req.userId} onClick={() => void decide(req.userId, 'approve')} className="inline-flex items-center gap-1 rounded-full bg-black text-white text-sm font-semibold px-3 py-1.5 disabled:opacity-50">
                            <Check className="w-3.5 h-3.5" aria-hidden="true" /> Confirm
                          </button>
                          <button disabled={busyId === req.userId} onClick={() => void decide(req.userId, 'reject')} className="inline-flex items-center gap-1 rounded-full border border-neutral-300 text-sm font-semibold px-3 py-1.5 disabled:opacity-50">
                            <X className="w-3.5 h-3.5" aria-hidden="true" /> Decline
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className={card}>
              <h2 className="text-base font-bold text-black">Verified members ({members.length})</h2>
              {members.length === 0 ? (
                <p className="text-sm text-neutral-400 mt-3">No verified members yet. Share your code to get started.</p>
              ) : (
                <ul className="mt-3 divide-y divide-neutral-100">
                  {members.map(m => (
                    <li key={m.userId} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-black truncate">{m.userName}</p>
                        <p className="text-xs text-neutral-500 truncate">{[m.service, m.courseTitle, m.userPhone].filter(Boolean).join(' · ')}</p>
                      </div>
                      <button disabled={busyId === m.userId} onClick={() => void remove(m)} className="shrink-0 text-sm font-semibold text-red-700 hover:underline disabled:opacity-50">Remove</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {activeTab === 'courses' && (
          <>
            <form onSubmit={addOffering} className={`${card} space-y-3`}>
              <div>
                <h2 className="text-base font-bold text-black">Add a course or service</h2>
                <p className="text-sm text-neutral-600 mt-1">Each course gets its own code, so you can see which course your verified people took.</p>
              </div>
              <label className="block"><Label>Title</Label>
                <input required value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="e.g. Electrical installation, Grade III" className={input} />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block"><Label>Kind</Label>
                  <select value={newType} onChange={e => setNewType(e.target.value as OrgOffering['type'])} className={input}>
                    <option value="Course">Course</option>
                    <option value="Service">Service</option>
                    <option value="Equipment">Equipment hire</option>
                  </select>
                </label>
                <label className="block"><Label>Fee (optional)</Label>
                  <input value={newPrice} onChange={e => setNewPrice(e.target.value)} placeholder="e.g. Ksh 12,000 a term" className={input} />
                </label>
              </div>
              <label className="block"><Label>Short description (optional)</Label>
                <input value={newDesc} onChange={e => setNewDesc(e.target.value)} placeholder="e.g. Three months, with an attachment" className={input} />
              </label>
              <button type="submit" className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-black text-white text-sm font-semibold py-3">
                <Plus className="w-4 h-4" aria-hidden="true" /> Add
              </button>
            </form>

            <div className={card}>
              <h2 className="text-base font-bold text-black">Your courses and services ({offerings.length})</h2>
              {offerings.length === 0 ? (
                <p className="text-sm text-neutral-400 mt-3">Nothing listed yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-neutral-100">
                  {offerings.map(item => {
                    const rc = item.type === 'Course' ? codeForCourse(item.id) : undefined;
                    return (
                      <li key={item.id} className="py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-black">{item.title} <span className="text-xs font-normal text-neutral-500">· {item.type === 'Equipment' ? 'Equipment hire' : item.type}</span></p>
                          {item.description && <p className="text-xs text-neutral-600 mt-0.5">{item.description}</p>}
                          {item.price && <p className="text-xs font-semibold text-neutral-800 mt-0.5">{item.price}</p>}
                          {item.type === 'Course' && (rc ? (
                            <p className="flex items-center gap-2 mt-1.5">
                              <span className="font-mono text-xs font-bold bg-neutral-100 px-2 py-0.5 rounded">{rc.code}</span>
                              <button onClick={() => copyCode(rc.code)} className="text-xs font-semibold underline">{copied === rc.code ? 'Copied' : 'Copy'}</button>
                              <span className="text-xs text-neutral-500">{rc.redeemed} verified</span>
                            </p>
                          ) : <p className="text-xs text-neutral-400 mt-1.5">{approved ? 'Making the code…' : 'Code comes after approval'}</p>)}
                        </div>
                        <button onClick={() => { if (confirm(`Delete ${item.title}?`)) saveOfferings(offerings.filter(o => o.id !== item.id)); }} className="text-neutral-400 hover:text-red-700 p-1" aria-label={`Delete ${item.title}`}>
                          <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}

        {activeTab === 'profile' && (
          <form onSubmit={saveProfile} className={`${card} space-y-3`}>
            <div>
              <h2 className="text-base font-bold text-black">Public profile</h2>
              <p className="text-sm text-neutral-600 mt-1">People see this when they tap your name on a member's profile.</p>
            </div>
            {saved && <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-sm text-black">{saved}</div>}
            <label className="block"><Label>Name</Label><input required value={name} onChange={e => setName(e.target.value)} className={input} /></label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block"><Label>Registration or accreditation number</Label><input value={regNo} onChange={e => setRegNo(e.target.value)} className={input} /></label>
              <label className="block"><Label>Location</Label><input value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. Industrial Area, Nairobi" className={input} /></label>
            </div>
            <label className="block"><Label>Contact phone</Label><input value={contactPhone} onChange={e => setContactPhone(e.target.value)} className={input} /></label>
            <label className="block"><Label>About</Label><textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} placeholder="What you do and who you train or serve" className={input} /></label>
            <label className="block"><Label>What being verified by you means (optional)</Label><textarea rows={2} value={rules} onChange={e => setRules(e.target.value)} placeholder="e.g. Completed our course and passed the trade test" className={input} /></label>
            <button type="submit" className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-black text-white text-sm font-semibold py-3">
              <Save className="w-4 h-4" aria-hidden="true" /> Save
            </button>
          </form>
        )}

        {activeTab === 'disputes' && (
          <div className={card}>
            <h2 className="text-base font-bold text-black">Rating disputes ({disputes.length})</h2>
            <p className="text-sm text-neutral-600 mt-1">Members can ask you to look at a review they think is unfair.</p>
            {disputes.length === 0 ? (
              <p className="text-sm text-neutral-400 mt-3">No disputes.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {disputes.map(d => (
                  <li key={d.id} className="rounded-xl border border-neutral-200 p-3">
                    <div className="flex justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-black">{d.providerName}</p>
                        <p className="text-xs text-neutral-500">Reviewer: {d.reviewerName}</p>
                      </div>
                      <span className="text-xs font-semibold text-neutral-600">{d.status}</span>
                    </div>
                    <p className="text-sm text-neutral-700 mt-2">{d.disputeReason}</p>
                    {d.status === 'Pending' && (
                      <div className="flex gap-2 mt-3">
                        <button onClick={() => onResolveDispute(org.id, d.id, 'resolve')} className="flex-1 rounded-full bg-black text-white text-sm font-semibold py-2">Resolve</button>
                        <button onClick={() => onResolveDispute(org.id, d.id, 'dismiss')} className="flex-1 rounded-full border border-neutral-300 text-sm font-semibold py-2">Dismiss</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default SaccoDashboard;
