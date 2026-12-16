import React, { useState } from 'react';
import type { ServiceProvider, CurrentPage, Coordinates } from '../types';
import { resolveLocationCoordinates, recordLocationCheckIn, isValidKenyaCoords, matchSpecificEstate } from '../utils/geoLocations';
import LocationPromptModal from './LocationPromptModal';
import { X, Zap, Building2, Users, Calendar, ShieldCheck, FileText, Package, LogOut } from 'lucide-react';

interface SideMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (page: CurrentPage | 'profile' | 'login' | 'skill_id') => void;
  currentUser: ServiceProvider | null;
  isSuperAdmin: boolean;
  onLogout: () => void;
  onOpenCompleteSignUp?: () => void;
  onOpenSecurity?: () => void;
  onUpdateUser?: (updated: ServiceProvider) => void;
  /** How many people are waiting for this organisation to confirm them. */
  orgPendingCount?: number;
}

const XIcon = () => (
  <X className="h-4 w-4 text-white/80 hover:text-white" aria-hidden="true" />
);

const ZapIcon = () => <Zap className="w-4 h-4 text-black" aria-hidden="true" />;

const BuildingIcon = () => <Building2 className="w-4 h-4 text-black" aria-hidden="true" />;

const UsersIcon = () => <Users className="w-4 h-4 text-black" aria-hidden="true" />;

const CalendarIcon = () => <Calendar className="w-4 h-4 text-black" aria-hidden="true" />;

const ShieldIcon = () => <ShieldCheck className="w-4 h-4 text-black" aria-hidden="true" />;

const DocumentIcon = () => <FileText className="w-4 h-4 text-black" aria-hidden="true" />;

const BoxIcon = () => <Package className="w-4 h-4 text-black" aria-hidden="true" />;

const LogoutIcon = () => <LogOut className="w-4 h-4" aria-hidden="true" />;

const SideMenu: React.FC<SideMenuProps> = ({
  isOpen,
  onClose,
  onNavigate,
  currentUser,
  isSuperAdmin,
  onLogout,
  onOpenCompleteSignUp,
  onOpenSecurity,
  onUpdateUser,
  orgPendingCount
}) => {
  const isOnline = Boolean(currentUser?.isOnline);
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);

  // Side menu is strictly available only for logged-in users
  if (!isOpen || !currentUser) return null;

  const handleToggleAvailability = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!currentUser) return;
    if (!isOnline) {
      setShowLocationPrompt(true);
    } else {
      onUpdateUser?.({
        ...currentUser,
        isOnline: false
      });
    }
  };

  // Going live from the menu saves the place and its coordinates, and records the check-in, the same as the profile page.
  const handleConfirmLocation = (newLocation: string, coords?: Coordinates) => {
    if (!currentUser) return;
    const resolved = resolveLocationCoordinates(newLocation, coords);
    const trusted = coords && isValidKenyaCoords(coords.lat, coords.lng) ? coords : matchSpecificEstate(newLocation);
    recordLocationCheckIn(currentUser, newLocation, trusted || undefined, 'live_status', `User checked in at ${newLocation} and went Live`).catch(() => {});
    onUpdateUser?.({
      ...currentUser,
      isOnline: true,
      location: newLocation,
      latitude: trusted ? trusted.lat : currentUser.latitude,
      longitude: trusted ? trusted.lng : currentUser.longitude,
      lastCheckInAt: new Date().toISOString(),
      lastCheckInLocation: resolved.estateName
    });
    setShowLocationPrompt(false);
  };

  // Only organisation accounts see the Org Console. A member who used an organisation's code is not one.
  const isOrgAccount = Boolean(currentUser && currentUser.accountType === 'organization');

  return (
    <div className="fixed inset-0 z-[110] flex font-sans">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-black/50 transition-opacity duration-200" 
        onClick={onClose}
      />
      
      {/* Drawer Panel - Minimalist Clean Theme */}
      <div className="relative w-[260px] sm:w-[280px] bg-white h-full shadow-2xl flex flex-col animate-slide-in-left select-none overflow-hidden">
        
        {/* Black Header - Same Drop/Height as NIKOSOKO Hero Banner (min-h-[160px]) */}
        <div className="bg-black text-white p-4 min-h-[160px] flex flex-col justify-between shrink-0 border-b border-neutral-800">
          <div className="flex items-center justify-between w-full">
            <div 
              onClick={() => {
                onNavigate('profile');
                onClose();
              }}
              className="relative group cursor-pointer flex items-center gap-2.5 min-w-0"
            >
              <div className="relative shrink-0">
                <img 
                  src={currentUser.avatarUrl} 
                  alt={currentUser.name} 
                  className="w-12 h-12 rounded-full object-cover border border-neutral-700 shadow-xs transition-transform group-hover:scale-105" 
                />
                <span 
                  className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-black ${
                    isOnline ? 'bg-brand-400' : 'bg-neutral-500'
                  }`}
                  title={isOnline ? 'Live' : 'Offline'}
                />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold text-xs text-white truncate group-hover:text-neutral-300 transition-colors">
                  {currentUser.name}
                </h2>
                <p className="text-2xs text-neutral-400 font-normal truncate">
                  {currentUser.service || currentUser.phone || 'Provider'}
                </p>
              </div>
            </div>

            {/* Close drawer button */}
            <button 
              onClick={onClose} 
              aria-label="Close menu"
              className="p-1 rounded-full hover:bg-neutral-800 transition-colors cursor-pointer text-neutral-400 hover:text-white shrink-0"
            >
              <XIcon />
            </button>
          </div>

          {/* Status & Toggle Pill */}
          <div className="flex items-center justify-between text-2xs pt-2 border-t border-neutral-800/80 w-full">
            <span className="text-neutral-300 font-normal flex items-center gap-1.5 truncate pr-2">
              <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-brand-400 animate-pulse' : 'bg-neutral-500'}`} />
              <span className="truncate">{isOnline ? (currentUser.location || 'Ruaka, Kiambu') : 'Offline'}</span>
            </span>
            <button
              type="button"
              onClick={handleToggleAvailability}
              className={`text-2xs font-bold px-2.5 py-1 rounded-full transition-all cursor-pointer shrink-0 ${
                isOnline 
                  ? 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700 hover:text-white border border-neutral-700' 
                  : 'bg-brand-500 text-black hover:bg-brand-400 shadow-xs'
              }`}
            >
              {isOnline ? 'Go offline' : 'Go live!'}
            </button>
          </div>
        </div>

        {/* Navigation List - Clean & Spacious Minimalist */}
        <div className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
          
          {/* Skill Hub */}
          <button
            type="button"
            onClick={() => {
              onNavigate('skill_id');
              onClose();
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
          >
            <span className="shrink-0 opacity-80">
              <ZapIcon />
            </span>
            <span className="text-xs font-semibold leading-none">$kill Hub</span>
          </button>

          {/* Saved Contacts */}
          <button
            type="button"
            onClick={() => {
              onNavigate('mycontacts');
              onClose();
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
          >
            <span className="shrink-0 opacity-80">
              <UsersIcon />
            </span>
            <span className="text-xs font-semibold leading-none">Saved Contacts</span>
          </button>

          {/* Bookings */}
          <button
            type="button"
            onClick={() => {
              onNavigate('bookings');
              onClose();
            }}
            className="w-full flex items-center justify-between px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
          >
            <div className="flex items-center gap-3">
              <span className="shrink-0 opacity-80">
                <CalendarIcon />
              </span>
              <span className="text-xs font-semibold leading-none">Bookings</span>
            </div>
            <span className="bg-brand-50 text-brand-700 border border-brand-200 text-3xs font-semibold px-2 py-0.5 rounded-full">
              Calendar & M-Pesa
            </span>
          </button>

          {/* Assets: what this person owns, from the Qaribu asset ledger (vehicles by plate, items by serial) */}
          <button
            type="button"
            onClick={() => {
              onNavigate('my_assets');
              onClose();
            }}
            className="w-full flex items-center justify-between px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
          >
            <div className="flex items-center gap-3">
              <span className="shrink-0 opacity-80">
                <BoxIcon />
              </span>
              <span className="text-xs font-semibold leading-none">Assets</span>
            </div>
            <span className="bg-neutral-100 text-neutral-600 border border-neutral-200 text-3xs font-semibold px-2 py-0.5 rounded-full">
              Bikes, vans & tools
            </span>
          </button>

          {/* Complete Skill Setup Notice (if incomplete profile) */}
          {!currentUser.isProfileCompleted && (
            <button
              type="button"
              onClick={() => {
                onOpenCompleteSignUp?.();
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2.5 bg-neutral-50 hover:bg-neutral-100 text-black rounded-xl transition-colors cursor-pointer text-left border border-neutral-200 my-1"
            >
              <div className="flex items-center gap-2.5">
                <span className="shrink-0 opacity-80">
                  <DocumentIcon />
                </span>
                <div>
                  <span className="text-xs font-semibold block leading-none">Complete Skill Profile</span>
                  <span className="text-3xs text-neutral-500 font-normal">Setup rates & details</span>
                </div>
              </div>
              <span className="w-1.5 h-1.5 rounded-full bg-black animate-ping" />
            </button>
          )}

          {/* Consoles Section (Only if Org or SuperAdmin) */}
          {(isOrgAccount || isSuperAdmin) && (
            <>
              <div className="my-2 border-t border-neutral-100" />
              <div className="px-3 pt-1 pb-0.5">
                <span className="text-3xs font-bold uppercase tracking-wider text-neutral-400">
                  Management
                </span>
              </div>
            </>
          )}

          {/* Org Console (Only visible to org/sacco accounts) */}
          {isOrgAccount && (
            <button
              type="button"
              onClick={() => {
                onNavigate('sacco_dashboard');
                onClose();
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
            >
              <span className="shrink-0 opacity-80">
                <BuildingIcon />
              </span>
              <span className="text-xs font-semibold leading-none">Org Console</span>
              {orgPendingCount ? (
                <span className="ml-auto rounded-full bg-amber-500 text-white text-2xs font-bold px-1.5 py-0.5" aria-label={`${orgPendingCount} waiting for you`}>
                  {orgPendingCount}
                </span>
              ) : null}
            </button>
          )}

          {onOpenSecurity && (
            <button
              type="button"
              onClick={() => { onOpenSecurity(); onClose(); }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
            >
              <span className="shrink-0 opacity-80"><ShieldIcon /></span>
              <span className="text-xs font-semibold leading-none">Authenticator app</span>
            </button>
          )}

          {/* Admin Console (Only visible to Super Admin) */}
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => {
                onNavigate('admin');
                onClose();
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-neutral-800 hover:text-black hover:bg-neutral-100 active:bg-neutral-200 rounded-xl transition-colors cursor-pointer text-left"
            >
              <span className="shrink-0 opacity-80">
                <ShieldIcon />
              </span>
              <span className="text-xs font-semibold leading-none">Admin Console</span>
            </button>
          )}
        </div>

        {/* Footer: Sign Out Button Only */}
        <div className="p-2.5 border-t border-neutral-200 bg-white shrink-0">
          <button
            type="button"
            onClick={() => {
              onLogout();
              onClose();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 hover:text-black rounded-xl transition-colors cursor-pointer font-semibold text-xs border border-neutral-200"
          >
            <LogoutIcon />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Location Modal */}
      {currentUser && (
        <LocationPromptModal 
          isOpen={showLocationPrompt}
          onClose={() => setShowLocationPrompt(false)}
          currentLocation={currentUser.location}
          onConfirm={handleConfirmLocation}
        />
      )}

      <style>{`
        @keyframes slide-in-left {
          from { transform: translateX(-100%); }
          to { transform: translateX(0); }
        }
        .animate-slide-in-left {
          animation: slide-in-left 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}</style>
    </div>
  );
};

export default SideMenu;
