import React from 'react';
import { Phone, Clock, ArrowLeft, X, Camera, ChevronLeft, ChevronRight, Check, Zap, BadgeCheck, Info, Star } from 'lucide-react';
import type { CatalogueItem, ServiceProvider } from '../types';
import { getDisplayRating } from '../utils/trustEngine';

interface CatalogueItemDetailModalProps {
  item: CatalogueItem;
  onClose: () => void;
  provider: ServiceProvider | null;
  isAuthenticated: boolean;
  onAuthClick: () => void;
  onInitiateContact: (provider: ServiceProvider) => boolean;
  onViewProfile?: (provider: ServiceProvider) => void;
}

const CallIcon = () => <Phone className="h-5 w-5" aria-hidden="true" />;
const WhatsAppIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.894 11.892-1.99 0-3.903-.52-5.586-1.456l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 4.315 1.731 6.086l.474 1.039-1.04 3.833 3.855-1.017z" /></svg>;
const ClockIcon = () => <Clock className="h-5 w-5" aria-hidden="true" />;

const CatalogueItemDetailModal: React.FC<CatalogueItemDetailModalProps> = ({ item, onClose, provider, isAuthenticated, onAuthClick, onInitiateContact, onViewProfile }) => {
  const [activeImageIndex, setActiveImageIndex] = React.useState(0);

  const handleCall = () => {
    if (!provider) return;
    if (!isAuthenticated) {
        onAuthClick();
    } else {
        if (onInitiateContact(provider)) {
            window.location.href = `tel:${provider.phone}`;
        }
    }
  }

  const handleWhatsApp = () => {
    if (!provider || !provider.whatsapp) return;
    if (!isAuthenticated) {
        onAuthClick();
    } else {
        if (onInitiateContact(provider)) {
            window.open(`https://wa.me/${provider.whatsapp}`, '_blank');
        }
    }
  }

  const images = item.imageUrls && item.imageUrls.length > 0 
    ? item.imageUrls.slice(0, 6) 
    : ['https://images.unsplash.com/photo-1581092160607-ee22621dd758?q=80&w=800'];

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-xs flex justify-center items-end sm:items-center z-50 animate-fade-in p-0 sm:p-4" onClick={onClose}>
      <div 
        className="bg-neutral-50 rounded-t-3xl sm:rounded-3xl shadow-sheet w-full max-w-md h-[92vh] sm:h-[88vh] flex flex-col animate-slide-in-up overflow-hidden relative border border-neutral-200" 
        onClick={e => e.stopPropagation()}
      >
        {/* STICKY TOP HEADER WITH BACK & CANCEL VIEW BUTTONS */}
        <div className="bg-white border-b border-neutral-200 px-4 py-3 flex items-center justify-between shrink-0 z-30 shadow-2xs">
          <button 
            onClick={onClose}
            className="flex items-center gap-1.5 text-xs font-black text-neutral-900 bg-neutral-100 hover:bg-black hover:text-white px-3 py-2 rounded-xl transition-all cursor-pointer active:scale-95"
            title="Go Back"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          
          <span className="text-2xs font-black uppercase text-neutral-500 tracking-wider">
            Product Description
          </span>

          <button 
            onClick={onClose}
            className="text-xs font-bold text-neutral-600 hover:text-black bg-neutral-100 hover:bg-neutral-200 px-3 py-2 rounded-xl transition-all cursor-pointer active:scale-95"
            title="Close"
          >
            <span className="inline-flex items-center gap-1">Close <X className="w-3.5 h-3.5" aria-hidden="true" /></span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar pb-24">
            {/* MAIN WORK PHOTO DISPLAY WITH BADGE */}
            <div className="relative w-full h-72 bg-neutral-900 group">
                <img 
                    src={images[activeImageIndex] || images[0]} 
                    alt={`${item.title} work photo ${activeImageIndex + 1}`} 
                    className="w-full h-full object-cover transition-all duration-300" 
                    onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?q=80&w=800';
                    }}
                />
                
                {/* PHOTO COUNTER BADGE */}
                <div className="absolute top-3 left-3 bg-black/80 backdrop-blur-md text-white px-3 py-1 rounded-full text-2xs font-black uppercase tracking-wider flex items-center gap-1.5 border border-white/20 shadow-md">
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Photo {activeImageIndex + 1} of {images.length}</span>
                </div>

                {/* NAVIGATION ARROWS */}
                {images.length > 1 && (
                    <>
                        <button
                            onClick={() => setActiveImageIndex(prev => (prev > 0 ? prev - 1 : images.length - 1))}
                            className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/70 text-white flex items-center justify-center font-bold text-base hover:bg-black transition cursor-pointer shadow-md"
                            aria-label="Previous photo"
                        >
                            <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                        </button>
                        <button
                            onClick={() => setActiveImageIndex(prev => (prev < images.length - 1 ? prev + 1 : 0))}
                            className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/70 text-white flex items-center justify-center font-bold text-base hover:bg-black transition cursor-pointer shadow-md"
                            aria-label="Next photo"
                        >
                            <ChevronRight className="w-5 h-5" aria-hidden="true" />
                        </button>
                    </>
                )}
            </div>

            {/* UP TO 6 THUMBNAIL STRIP */}
            {images.length > 1 && (
                <div className="bg-neutral-900 px-4 py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar border-b border-neutral-800">
                    {images.map((imgUrl, idx) => (
                        <button
                            key={idx}
                            onClick={() => setActiveImageIndex(idx)}
                            className={`relative flex-shrink-0 w-12 h-12 rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                                activeImageIndex === idx 
                                    ? 'border-amber-400 scale-105 shadow-md' 
                                    : 'border-transparent opacity-60 hover:opacity-100'
                            }`}
                        >
                            <img src={imgUrl} alt={`Thumbnail ${idx + 1}`} className="w-full h-full object-cover" />
                            {activeImageIndex === idx && (
                                <div className="absolute inset-0 border border-amber-400 rounded-lg pointer-events-none"></div>
                            )}
                        </button>
                    ))}
                    <span className="text-3xs font-bold text-neutral-400 uppercase tracking-widest ml-auto flex-shrink-0">
                        Gallery ({images.length}/6)
                    </span>
                </div>
            )}

            {/* E-COMMERCE PRODUCT DESCRIPTION CONTENT */}
            <div className="p-4 space-y-4">
              {/* Category & Badge Row */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-black text-brand uppercase tracking-widest bg-brand-50 px-2.5 py-1 rounded-md border border-brand-200">
                  {item.category || 'Service Listing'}
                </span>

                {item.isVerified ? (
                  <span className="bg-brand-100 text-brand-800 text-3xs font-black px-2.5 py-1 rounded-md flex items-center gap-1 border border-brand-300">
                    <Check className="w-3.5 h-3.5" strokeWidth={2.5} aria-hidden="true" /> Verified Listing
                  </span>
                ) : (
                  <span className="bg-amber-100 text-amber-800 text-3xs font-black px-2.5 py-1 rounded-md border border-amber-300">
                    Neighborhood Verified
                  </span>
                )}
              </div>

              {/* Title & Price PDP Banner */}
              <div className="space-y-1">
                <h1 className="text-xl font-extrabold text-neutral-900 leading-snug">{item.title}</h1>
                <div className="flex items-baseline gap-2 pt-1">
                  <span className="text-2xl font-black text-ink font-mono">{item.price}</span>
                  {item.discountInfo && (
                    <span className="text-xs font-bold text-brand-700 bg-brand-50 px-2 py-0.5 rounded border border-brand-200">
                      {item.discountInfo}
                    </span>
                  )}
                </div>
              </div>

              {/* Product Spec Highlights Grid */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                {item.duration && (
                  <div className="p-2.5 bg-white rounded-xl border border-neutral-200 flex items-center gap-2">
                    <div className="p-1.5 bg-blue-50 text-blue-600 rounded-lg shrink-0">
                      <ClockIcon />
                    </div>
                    <div>
                      <p className="text-3xs font-bold text-neutral-400 uppercase">Turnaround / Duration</p>
                      <p className="font-extrabold text-neutral-900 text-2xs">{item.duration}</p>
                    </div>
                  </div>
                )}

                {item.serialNumber && (
                  <div className="p-2.5 bg-white rounded-xl border border-neutral-200 flex items-center gap-2">
                    <div className="p-1.5 bg-purple-50 text-purple-600 rounded-lg shrink-0 text-xs font-mono font-bold">
                      #
                    </div>
                    <div>
                      <p className="text-3xs font-bold text-neutral-400 uppercase">Serial Ref</p>
                      <p className="font-mono text-neutral-900 text-2xs font-bold">{item.serialNumber}</p>
                    </div>
                  </div>
                )}

                <div className="p-2.5 bg-white rounded-xl border border-neutral-200 flex items-center gap-2">
                  <div className="p-1.5 bg-amber-50 text-amber-600 rounded-lg shrink-0 text-xs font-bold">
                    <Zap className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-3xs font-bold text-neutral-400 uppercase">Availability</p>
                    <p className="font-extrabold text-neutral-900 text-2xs">In Stock / Direct Hire</p>
                  </div>
                </div>
              </div>

              {/* Service Verification Banner */}
              <div className={`p-3 rounded-xl text-xs ${item.isVerified ? 'bg-brand-50/90 border border-brand-200 text-brand-900' : 'bg-amber-50/90 border border-amber-200 text-amber-900'}`}>
                <p className="font-bold flex items-center gap-1.5">
                  {item.isVerified ? <BadgeCheck className="w-4 h-4 shrink-0" aria-hidden="true" /> : <Info className="w-4 h-4 shrink-0" aria-hidden="true" />}
                  <span>
                    {item.isVerified
                        ? "Verified Service Listing: Provider credentials & work history verified."
                        : "Neighborhood Listing: Contact provider directly to confirm appointment & scope."
                    }
                  </span>
                </p>
              </div>

              {/* Seller / Provider Card */}
              {provider && (
                  <div className="pt-2">
                      <p className="text-2xs font-extrabold text-neutral-400 uppercase tracking-wider mb-1.5">Sold & Fulfilled By</p>
                      <div
                          className={`flex items-center justify-between bg-white p-3 rounded-xl border border-neutral-200 shadow-2xs ${onViewProfile ? 'cursor-pointer hover:border-black transition-colors' : ''}`}
                          onClick={onViewProfile ? () => onViewProfile(provider) : undefined}
                      >
                          <div className="flex items-center gap-2.5">
                              <img src={provider.avatarUrl} alt={provider.name} className="w-10 h-10 rounded-full object-cover border border-neutral-200" />
                              <div>
                                  <p className="text-xs font-black text-black flex items-center gap-1">
                                      <span>{provider.name}</span>
                                      {(provider.isVerified || item.isVerified) && (
                                          <BadgeCheck className="w-4 h-4 text-blue-500 inline-block flex-shrink-0" aria-hidden="true" />
                                      )}
                                      {(() => {
                                          const displayRating = getDisplayRating(provider);
                                          return displayRating.show ? (
                                              <span className="text-neutral-700 font-mono text-xs font-bold inline-flex items-center gap-0.5"><Star className="w-3.5 h-3.5 text-amber-500 fill-current" aria-hidden="true" />{displayRating.value.toFixed(1)}</span>
                                          ) : (
                                              <span className="text-neutral-700 font-mono text-xs font-bold">New</span>
                                          );
                                      })()}
                                  </p>
                                  <p className="text-2xs text-neutral-500 font-medium">{provider.service} • {provider.location}</p>
                              </div>
                          </div>
                      </div>
                  </div>
              )}

              {/* Detailed Description */}
              <div className="pt-3 border-t border-neutral-200 space-y-1.5">
                  <h2 className="text-xs font-black uppercase text-neutral-500 tracking-wider">Product / Service Overview</h2>
                  <p className="text-xs text-neutral-800 leading-relaxed bg-white p-3.5 rounded-xl border border-neutral-200 whitespace-pre-line font-medium">
                    {item.description}
                  </p>
              </div>

              {item.externalLink && (
                  <div className="pt-2">
                      <a href={item.externalLink} target="_blank" rel="noopener noreferrer" className="block w-full bg-brand-600 text-white font-extrabold py-3 px-4 rounded-xl text-center text-xs uppercase tracking-wider transition-colors hover:bg-brand-700 active-scale shadow-md">
                          Visit External Resource / Course Page &rarr;
                      </a>
                  </div>
              )}
            </div>
        </div>

        {/* E-COMMERCE STICKY BOTTOM BAR WITH CALL / WHATSAPP / CLOSE */}
        <div className="absolute bottom-0 left-0 right-0 p-3 bg-white border-t border-neutral-200 shadow-sheet flex items-center gap-2 z-30">
          <button 
            onClick={onClose} 
            className="py-3.5 px-3 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-bold text-xs rounded-xl transition-colors cursor-pointer active:scale-95 shrink-0"
            title="Close"
          >
            Close
          </button>
          
          {provider?.phone && (
              <button onClick={handleCall} className="flex-1 bg-neutral-900 text-white font-black py-3.5 px-3 rounded-xl hover:bg-black transition-colors flex items-center justify-center gap-1.5 text-xs uppercase tracking-wider active-scale cursor-pointer shadow-md">
                  <CallIcon /> Call
              </button>
          )}
          {provider?.whatsapp && (
              <button onClick={handleWhatsApp} className="flex-1 bg-ink text-white font-black py-3.5 px-3 rounded-xl hover:opacity-90 transition-colors flex items-center justify-center gap-1.5 text-xs uppercase tracking-wider active-scale cursor-pointer shadow-md">
                  <WhatsAppIcon /> WhatsApp
              </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default CatalogueItemDetailModal;