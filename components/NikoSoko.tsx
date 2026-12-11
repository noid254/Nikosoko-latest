import React, { useState, useMemo } from 'react';
import type { ServiceProvider, CatalogueItem, CurrentPage, AppBrandingConfig, Coordinates, HeroBanner } from '../types';
import { getHeroBanners } from '../services/api';
import { normalizeSkills } from '../utils/skills';
import { recalculateProvidersDistances, findNearestEstate, compareByDistance, calculateHaversineDistance } from '../utils/geoLocations';
import ServiceCard from './ServiceCard';
import CatalogueItemDetailModal from './CatalogueItemDetailModal';
import OrgDetailModal from './OrgDetailModal';
import HomeTiles from './HomeTiles';
import {
  Menu, Search, MapPin, ChevronDown, X, Plus, User, Wrench, Bell,
  Motorbike, CarTaxiFront, Zap, ShowerHead, Droplet, Tv, Scissors, SprayCan, Toolbox, Package, Sun, BookOpen
} from 'lucide-react';

const MenuIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4 text-white' }) => (
  <Menu className={className} aria-hidden="true" />
);

const SearchIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4 text-neutral-400' }) => (
  <Search className={className} aria-hidden="true" />
);

const PinIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <MapPin className={className} aria-hidden="true" />
);

const ChevronDownIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <ChevronDown className={className} aria-hidden="true" />
);

const CloseIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <X className={className} aria-hidden="true" />
);

const PlusIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <Plus className={className} aria-hidden="true" />
);

const UserIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <User className={className} aria-hidden="true" />
);

const WrenchIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <Wrench className={className} aria-hidden="true" />
);

const BellIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4 text-white' }) => (
  <Bell className={className} aria-hidden="true" />
);

interface NikoSokoProps {
    providers: ServiceProvider[];
    catalogueItems?: CatalogueItem[];
    brandingConfig?: AppBrandingConfig;
    onSelectProvider: (p: ServiceProvider) => void;
    searchTerm: string;
    setSearchTerm: (t: string) => void;
    onBack: () => void;
    onMessagesClick: () => void;
    hasNewMessages: boolean;
    onNavigate: (p: CurrentPage) => void;
    currentUser: ServiceProvider | null;
    guestCoords?: Coordinates;
    onViewSacco?: (p: ServiceProvider) => void;
    isAuthenticated?: boolean;
    onAuthClick?: () => void;
    onInitiateContact?: (provider: ServiceProvider) => boolean;
    onBookProvider?: (provider: ServiceProvider) => void;
}

interface HighlightCategory {
    id: string;
    title: string;
    keyword: string;
    icon: React.ElementType;
}

const HIGHLIGHT_CATEGORIES: HighlightCategory[] = [
    { id: 'boda', title: 'Boda', keyword: 'boda', icon: Motorbike },
    { id: 'taxi', title: 'Taxi', keyword: 'taxi', icon: CarTaxiFront },
    { id: 'electrician', title: 'Electrician', keyword: 'electric', icon: Zap },
    { id: 'plumber', title: 'Plumber', keyword: 'plumb', icon: ShowerHead },
    { id: 'refills', title: 'Gas & Water', keyword: 'refill', icon: Droplet },
    { id: 'tv', title: 'TV Mounting', keyword: 'tv', icon: Tv },
    { id: 'braiding', title: 'Braiding', keyword: 'braid', icon: Scissors },
    { id: 'cleaner', title: 'Cleaning', keyword: 'clean', icon: SprayCan },
    { id: 'mechanic', title: 'Mechanic & Tech', keyword: 'repair', icon: Toolbox },
    { id: 'courier', title: 'Delivery', keyword: 'deliver', icon: Package },
    { id: 'solar', title: 'Solar', keyword: 'solar', icon: Sun },
    { id: 'tutoring', title: 'Tutoring', keyword: 'tutor', icon: BookOpen }
];

const NikoSoko: React.FC<NikoSokoProps> = ({ 
    providers, catalogueItems = [], brandingConfig, onSelectProvider, searchTerm, setSearchTerm, onBack, onMessagesClick,
    hasNewMessages, onNavigate, currentUser, guestCoords, onViewSacco, isAuthenticated = false, onAuthClick, onInitiateContact, onBookProvider
}) => {
    const [activeTab, setActiveTab] = useState<'pros' | 'services'>('pros');
    const [localSearch, setLocalSearch] = useState(searchTerm || '');
    const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
    const [selectedCatalogueItem, setSelectedCatalogueItem] = useState<CatalogueItem | null>(null);
    const [selectedOrgModal, setSelectedOrgModal] = useState<{ orgName: string; cert?: any } | null>(null);

    // Location and Distance Sync State (syncs with user profile or default)
    const [userHubLocation, setUserHubLocation] = useState<string>(
        currentUser?.location || 'Ruaka, Kiambu County'
    );
    const [userHubCoords, setUserHubCoords] = useState<Coordinates | undefined>(undefined);

    // Sync when current user location updates
    React.useEffect(() => {
        if (currentUser?.location) {
            setUserHubLocation(currentUser.location);
        }
    }, [currentUser?.location]);

    React.useEffect(() => {
        const lat = typeof currentUser?.latitude === 'number' ? currentUser.latitude : guestCoords?.lat;
        const lng = typeof currentUser?.longitude === 'number' ? currentUser.longitude : guestCoords?.lng;
        if (typeof lat === 'number' && typeof lng === 'number') {
            setUserHubCoords({ lat, lng });
            const nearest = findNearestEstate(lat, lng);
            setUserHubLocation(nearest.displayName);
        }
    }, [currentUser?.latitude, currentUser?.longitude, guestCoords?.lat, guestCoords?.lng]);

    // Location-targeted hero banner: nearest banner whose radius covers the user, else one
    // matching the user's area name, else a banner with no location (shown everywhere).
    const [heroBanners, setHeroBanners] = useState<HeroBanner[]>([]);
    React.useEffect(() => { getHeroBanners().then(setHeroBanners); }, []);
    const activeHero = useMemo(() => {
        const hasGeo = (b: HeroBanner) => typeof b.latitude === 'number' && typeof b.longitude === 'number';
        if (userHubCoords) {
            const inRange = heroBanners
                .filter(hasGeo)
                .map(b => ({ b, d: calculateHaversineDistance(userHubCoords.lat, userHubCoords.lng, b.latitude as number, b.longitude as number) }))
                .filter(x => x.d <= (x.b.radiusKm || 5))
                .sort((a, c) => a.d - c.d);
            if (inRange.length) return inRange[0].b;
        }
        const here = (userHubLocation || '').toLowerCase();
        if (here) {
            const byName = heroBanners.find(b => b.area && here.includes(b.area.toLowerCase()));
            if (byName) return byName;
        }
        return heroBanners.find(b => !hasGeo(b) && !b.area) || null;
    }, [heroBanners, userHubCoords, userHubLocation]);

    // Dynamically recalculate distances for all providers based on the user's active location
    const providersWithDistances = useMemo(() => {
        return recalculateProvidersDistances(providers, userHubLocation, userHubCoords);
    }, [providers, userHubLocation, userHubCoords]);

    const handleCategoryClick = (cat: HighlightCategory) => {
        if (selectedCategory === cat.id) {
            setSelectedCategory(null);
            setLocalSearch('');
            setSearchTerm('');
        } else {
            setSelectedCategory(cat.id);
            setLocalSearch(cat.title);
            setSearchTerm(cat.keyword);
        }
    };

    const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setLocalSearch(val);
        setSearchTerm(val);
        if (!val) {
            setSelectedCategory(null);
        }
    };

    // Filtered nearby professionals with dynamically recalculated distances
    const filteredAndSortedProviders = useMemo(() => {
        let result = [...providersWithDistances].filter(p => p.category !== 'PERSONAL' && !p.premiseId);
        const activeQuery = (searchTerm || localSearch).toLowerCase().trim();

        if (activeQuery) {
            result = result.filter(p => {
                const nameMatch = p.name.toLowerCase().includes(activeQuery);
                const serviceMatch = p.service.toLowerCase().includes(activeQuery);
                const locationMatch = p.location.toLowerCase().includes(activeQuery);
                const aboutMatch = (p.about || '').toLowerCase().includes(activeQuery);
                const categoryMatch = (p.category || '').toLowerCase().includes(activeQuery);
                const skillMatch = normalizeSkills(p.skills).some(s => 
                    (s.skillTitle || s.name || '').toLowerCase().includes(activeQuery) ||
                    (s.category || '').toLowerCase().includes(activeQuery) ||
                    (s.description || '').toLowerCase().includes(activeQuery)
                );
                return nameMatch || serviceMatch || locationMatch || aboutMatch || categoryMatch || skillMatch;
            });
        }
        
        return result.sort((a, b) => {
            const aSacco = a.isSaccoVerified || a.saccoMember?.status === 'Confirmed' ? 1 : 0;
            const bSacco = b.isSaccoVerified || b.saccoMember?.status === 'Confirmed' ? 1 : 0;
            if (bSacco !== aSacco) return bSacco - aSacco;
            return compareByDistance(a, b);
        });
    }, [providersWithDistances, searchTerm, localSearch]);

    // Filtered service listings (catalogue items - strictly services offered by professionals)
    const filteredAndSortedServices = useMemo(() => {
        let result = catalogueItems.filter(item => item.category !== 'Product');
        const activeQuery = (searchTerm || localSearch).toLowerCase().trim();

        if (activeQuery) {
            result = result.filter(item => {
                const provider = providers.find(p => p.id === item.providerId);
                const titleMatch = item.title.toLowerCase().includes(activeQuery);
                const categoryMatch = (item.category || '').toLowerCase().includes(activeQuery);
                const descMatch = (item.description || '').toLowerCase().includes(activeQuery);
                const priceMatch = (item.price || '').toLowerCase().includes(activeQuery);
                const providerMatch = provider ? (
                    provider.name.toLowerCase().includes(activeQuery) ||
                    provider.location.toLowerCase().includes(activeQuery) ||
                    provider.service.toLowerCase().includes(activeQuery)
                ) : false;

                return titleMatch || categoryMatch || descMatch || priceMatch || providerMatch;
            });
        }

        return result;
    }, [catalogueItems, providers, searchTerm, localSearch]);

    const activeItemProvider = selectedCatalogueItem 
        ? providers.find(p => p.id === selectedCatalogueItem.providerId) || null 
        : null;

    const [isChangingLocation, setIsChangingLocation] = useState(false);
    const [customLocInput, setCustomLocInput] = useState('');

    const POPULAR_LOCATIONS = [
        'Ruaka, Kiambu',
        'Nairobi CBD',
        'Kasarani, Nairobi',
        'Westlands, Nairobi',
        'Kilimani, Nairobi',
        'Industrial Area, Nairobi',
        'Roysambu, Nairobi',
        'Karen, Nairobi',
        'Thika Town'
    ];

    const handleSelectLocation = (loc: string) => {
        setUserHubLocation(loc);
        setIsChangingLocation(false);
    };

    return (
        <div className="w-full max-w-md mx-auto bg-white min-h-screen font-sans pb-20 relative border-x border-neutral-200">
            {/* STICKY TOP BAR - hamburger, location pin (between icons, single line), bell */}
            <header className="bg-black text-white px-3 py-2.5 flex items-center justify-between gap-2 sticky top-0 z-30">
                <button
                    onClick={onBack}
                    aria-label="Open Menu"
                    className="p-1.5 text-white hover:text-neutral-300 transition-colors flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
                >
                    <MenuIcon className="h-5 w-5 text-white" />
                </button>

                <button
                    onClick={() => setIsChangingLocation(!isChangingLocation)}
                    className="flex items-center gap-1 min-w-0 px-2.5 py-1.5 rounded-full hover:bg-white/10 transition-colors cursor-pointer"
                >
                    <PinIcon className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span className="text-xs font-bold truncate max-w-[130px]">{userHubLocation}</span>
                    <ChevronDownIcon className={`h-3 w-3 text-white/50 shrink-0 transition-transform duration-200 ${isChangingLocation ? 'rotate-180' : ''}`} />
                </button>

                {/* Notification Bell Button */}
                {(() => {
                    const isUnread = hasNewMessages || Boolean(currentUser && !currentUser.isProfileCompleted);
                    return (
                        <button
                            onClick={onMessagesClick}
                            aria-label="Notifications"
                            className="relative p-1.5 text-white hover:text-neutral-300 transition-colors flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
                        >
                            <BellIcon className="h-5 w-5 text-white" />
                            {isUnread && <div className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full animate-pulse"></div>}
                        </button>
                    );
                })()}
            </header>

            {/* Quick Location Switcher Dropdown */}
            {isChangingLocation && (
                <div className="bg-white border-b border-neutral-200 px-3 py-2.5 space-y-2">
                    <p className="text-2xs text-neutral-600 font-bold uppercase tracking-wider">Select your location to see accurate travel distances:</p>
                    <div className="flex flex-wrap gap-1.5">
                        {POPULAR_LOCATIONS.map(loc => (
                            <button
                                key={loc}
                                onClick={() => handleSelectLocation(loc)}
                                className={`px-2 py-1 text-2xs font-bold rounded-lg border transition-all cursor-pointer ${
                                    userHubLocation.toLowerCase().includes(loc.split(',')[0].toLowerCase())
                                        ? 'bg-amber-500 text-black border-amber-600 font-black'
                                        : 'bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-100'
                                }`}
                            >
                                {loc}
                            </button>
                        ))}
                    </div>
                    <div className="flex gap-1.5 pt-1">
                        <input
                            type="text"
                            placeholder="Or enter specific estate (e.g. Kasarani, Karen)..."
                            value={customLocInput}
                            onChange={(e) => setCustomLocInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && customLocInput.trim()) {
                                    handleSelectLocation(customLocInput.trim());
                                    setCustomLocInput('');
                                }
                            }}
                            className="flex-1 bg-white border border-neutral-300 rounded-lg px-2 py-1 text-xs text-black placeholder-neutral-400 outline-none focus:border-black"
                        />
                        <button
                            onClick={() => {
                                if (customLocInput.trim()) {
                                    handleSelectLocation(customLocInput.trim());
                                    setCustomLocInput('');
                                }
                            }}
                            className="px-3 py-1 bg-black text-white text-2xs font-bold uppercase rounded-lg cursor-pointer"
                        >
                            Set
                        </button>
                    </div>
                </div>
            )}

            {/* HERO BANNER - branded wordmark on black, search bar overlapping the bottom edge */}
            {/* min-h matches the SideMenu black header (min-h-[160px]) so the two black
                blocks drop to the same depth; the slack lands under the wordmark. */}
            <div className="relative bg-ink px-6 pt-6 pb-8 min-h-[160px]">
                {/* Source artwork is a square 1408x1408 file with a lot of black
                    padding around the wordmark; crop to just that band via
                    object-cover so the visible logo actually fills the width. */}
                <div
                    className="w-[65%] mx-auto aspect-[9/2] overflow-hidden cursor-pointer"
                    onClick={() => { setLocalSearch(''); setSearchTerm(''); setSelectedCategory(null); }}
                >
                    <img
                        src="https://i.imgur.com/YzrNOe1.jpeg"
                        alt="NikoSoko - Nearby, Skilled and Ready"
                        className="w-full h-full object-cover object-center select-none"
                    />
                </div>
                <div className="absolute left-6 right-6 -bottom-5">
                    <div className="bg-white border border-neutral-200 shadow-lg rounded-xl flex items-center px-3 py-2 transition-colors focus-within:border-black">
                        <SearchIcon />
                        <input
                            className="w-full bg-transparent outline-none text-xs text-black placeholder-neutral-500 font-medium ml-2 h-7"
                            placeholder="Search electrician, boda, TV mount, water, gas..."
                            value={localSearch}
                            onChange={handleSearchChange}
                        />
                        {localSearch && (
                            <button
                                onClick={() => {
                                    setLocalSearch('');
                                    setSearchTerm('');
                                    setSelectedCategory(null);
                                }}
                                aria-label="Clear search"
                                className="text-neutral-400 hover:text-black p-1 -mr-1 rounded-full hover:bg-neutral-100 transition-colors cursor-pointer shrink-0"
                            >
                                <CloseIcon className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* QUICK FILTERS - MINIMAL MONOCHROME PILLS WITH SCROLL AFFORDANCE */}
            {/* pt-7 clears the search bar card overlapping down from the hero above */}
            <div className="px-3 pt-7 pb-2 bg-white">
                <div className="relative flex items-center">
                    <div className="flex gap-1.5 overflow-x-auto no-scrollbar pr-8 py-0.5 w-full scroll-smooth">
                        {HIGHLIGHT_CATEGORIES.map(cat => {
                            const isSelected = selectedCategory === cat.id;
                            const CatIcon = cat.icon;
                            return (
                                <button
                                    key={cat.id}
                                    onClick={() => handleCategoryClick(cat)}
                                    className={`px-3 py-1.5 border rounded-full text-2xs font-extrabold uppercase tracking-wider transition-all flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap active:scale-95 cursor-pointer ${
                                        isSelected
                                            ? 'bg-black text-white border-black shadow-sm'
                                            : 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50'
                                    }`}
                                >
                                    <CatIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span>{cat.title}</span>
                                </button>
                            );
                        })}
                    </div>
                    {/* Right Fade Gradient Scroll Indicator */}
                    <div className="absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white via-white/80 to-transparent pointer-events-none z-10" />
                </div>
            </div>

            {/* HERO BANNER - location-targeted, falls back to the generic branding banner */}
            {(activeHero || brandingConfig?.heroBannerUrl) && (
                <div className="px-3 pt-3">
                    <div className="relative rounded-2xl overflow-hidden shadow-card h-36">
                        <img src={activeHero?.imageUrl || brandingConfig?.heroBannerUrl} alt={activeHero?.title || 'NikoSoko'} className="absolute inset-0 w-full h-full object-cover" onError={(e) => { (e.target as HTMLElement).style.display = "none"; }} />
                        <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/40 to-transparent" />
                        <div className="relative z-10 h-full flex flex-col justify-center px-4 max-w-[70%]">
                            {activeHero?.area && <span className="self-start mb-1 bg-white/20 text-white text-3xs font-black uppercase tracking-wider px-2 py-0.5 rounded-full">{activeHero.area}</span>}
                            <h3 className="text-white font-black text-base leading-tight">{activeHero?.title || 'Top Pros Near You'}</h3>
                            <p className="text-white/90 text-2xs font-medium mt-1 leading-snug">{activeHero ? activeHero.subtitle : 'See ratings and verification before you call'}</p>
                            <button onClick={() => setActiveTab("pros")} className="mt-2.5 self-start bg-white text-black text-2xs font-black uppercase tracking-wide px-3.5 py-1.5 rounded-full active:scale-95 transition-transform">Find a pro</button>
                        </div>
                    </div>
                </div>
            )}

            {/* MAIN CONTENT HEADER WITH FULL-WIDTH TOGGLE SWITCH */}
            <main className="px-3 pt-4">
                <HomeTiles onNavigate={onNavigate} />
                {/* HEADER TITLE, FULL-WIDTH TOGGLE SWITCH & SUBTITLE */}
                <div id="marketplace" className="scroll-mt-14 pb-4 border-b border-neutral-200 mb-4">
                    {/* SEGMENTED TOGGLE WITH ICONS & COUNTS */}
                    <div className="flex w-full border border-black rounded-xl p-1 bg-white gap-1">
                        <button
                            onClick={() => setActiveTab('pros')}
                            className={`flex-1 py-2 rounded-lg text-2xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                                activeTab === 'pros'
                                    ? 'bg-black text-white'
                                    : 'text-black hover:bg-neutral-100'
                            }`}
                            title="Browse verified local professionals"
                        >
                            <UserIcon className="h-3.5 w-3.5" />
                            <span>Pros</span>
                            <span className={`text-3xs font-mono font-bold px-1.5 py-0.5 rounded-full ${
                                activeTab === 'pros' ? 'bg-white/20 text-white' : 'bg-neutral-100 text-black'
                            }`}>
                                {filteredAndSortedProviders.length}
                            </span>
                        </button>
                        <button
                            onClick={() => setActiveTab('services')}
                            className={`flex-1 py-2 rounded-lg text-2xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                                activeTab === 'services'
                                    ? 'bg-black text-white'
                                    : 'text-black hover:bg-neutral-100'
                            }`}
                            title="Browse fixed-price services & catalog items"
                        >
                            <WrenchIcon className="h-3.5 w-3.5" />
                            <span>Services</span>
                            <span className={`text-3xs font-mono font-bold px-1.5 py-0.5 rounded-full ${
                                activeTab === 'services' ? 'bg-white/20 text-white' : 'bg-neutral-100 text-black'
                            }`}>
                                {filteredAndSortedServices.length}
                            </span>
                        </button>
                    </div>

                    {/* HELPER SUBTITLE */}
                    <p className="text-2xs text-neutral-500 font-medium mt-2.5 px-0.5">
                        {activeTab === 'pros'
                            ? 'Verified profiles and skilled experts near you'
                            : 'Fixed-price packages from local providers'}
                    </p>
                </div>

                {/* TAB CONTENTS */}
                {activeTab === 'pros' ? (
                    /* NEARBY PROS GRID */
                    <div>
                        <div className="grid grid-cols-2 gap-2.5">
                            {filteredAndSortedProviders.map(provider => (
                                <ServiceCard 
                                    key={provider.id} 
                                    provider={provider} 
                                    cardType="professional"
                                    searchTerm={localSearch || searchTerm}
                                    onClick={() => onSelectProvider(provider)} 
                                    onViewSacco={onViewSacco}
                                    onViewOrg={(orgName, cert) => setSelectedOrgModal({ orgName, cert })}
                                />
                            ))}
                        </div>

                        {filteredAndSortedProviders.length === 0 && (
                            <div className="py-12 text-center text-neutral-500 border border-dashed border-neutral-300 p-4 mt-2">
                                <p className="font-bold text-xs text-black uppercase tracking-wider">No professionals found</p>
                                <p className="text-2xs text-neutral-500 mt-1">Try another search keyword or clear filters.</p>
                            </div>
                        )}
                    </div>
                ) : (
                    /* SERVICE LISTINGS GRID - LISTINGS MADE BY PROFESSIONALS */
                    <div>
                        <div className="grid grid-cols-2 gap-2.5">
                            {filteredAndSortedServices.map((item, idx) => {
                                const provider = providersWithDistances.find(p => p.id === item.providerId);
                                const photo = item.imageUrls?.[0] || 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?q=80&w=400';

                                return (
                                    <ServiceCard 
                                        key={item.id ? `item_${item.id}_${idx}` : `item_${idx}`}
                                        provider={provider || {
                                            id: item.providerId || `p_${idx}`,
                                            name: 'Artisan Specialist',
                                            phone: '',
                                            service: item.title,
                                            avatarUrl: photo,
                                            coverImageUrl: photo,
                                            rating: 0,
                                            distanceKm: 4,
                                            hourlyRate: 0,
                                            rateType: 'per day',
                                            currency: 'KES',
                                            isVerified: Boolean(item.isVerified),
                                            about: item.description,
                                            works: item.imageUrls || [],
                                            category: item.category || 'Trade Service',
                                            location: 'Nairobi',
                                            isOnline: false,
                                            accountType: 'individual',
                                            flagCount: 0,
                                            views: 10,
                                            cta: ['call', 'chat']
                                        }}
                                        cardType="service"
                                        serviceTitle={item.title}
                                        serviceImage={photo}
                                        servicePrice={item.price}
                                        serviceDescription={item.description}
                                        serviceCategory={item.category}
                                        isItemVerified={item.isVerified}
                                        onClick={() => setSelectedCatalogueItem(item)} 
                                        onViewSacco={onViewSacco}
                                        onViewOrg={(orgName, cert) => setSelectedOrgModal({ orgName, cert })}
                                    />
                                );
                            })}
                        </div>

                        {filteredAndSortedServices.length === 0 && (
                            <div className="py-12 text-center text-neutral-500 border border-dashed border-neutral-300 p-4 mt-2">
                                <p className="font-bold text-xs text-black uppercase tracking-wider">No service listings found</p>
                                <p className="text-2xs text-neutral-500 mt-1">Try another search keyword or switch to Pros tab.</p>
                            </div>
                        )}
                    </div>
                )}
            </main>

            {/* FLOATING BUTTON PROMPTING USERS TO SELL A SERVICE */}
            <div className="fixed bottom-6 right-4 z-40">
                <button
                    onClick={() => {
                        if (!isAuthenticated) {
                            if (onAuthClick) onAuthClick();
                        } else {
                            onNavigate('sellService');
                        }
                    }}
                    className="bg-black hover:bg-neutral-900 text-white font-black text-xs uppercase tracking-wider px-4 py-3 rounded-full shadow-2xl border border-neutral-700 flex items-center gap-2 transition-all active:scale-95 cursor-pointer group"
                    title="List & Sell a Service on NikoSoko"
                >
                    <span className="w-5 h-5 rounded-full bg-white text-black flex items-center justify-center group-hover:scale-110 transition-transform">
                        <PlusIcon className="h-3 w-3" />
                    </span>
                    <span>Sell a Service</span>
                </button>
            </div>

            {/* SERVICE ITEM DETAIL MODAL */}
            {selectedCatalogueItem && (
                <CatalogueItemDetailModal
                    item={selectedCatalogueItem}
                    onClose={() => setSelectedCatalogueItem(null)}
                    provider={activeItemProvider}
                    isAuthenticated={isAuthenticated}
                    onAuthClick={onAuthClick || (() => {})}
                    onInitiateContact={onInitiateContact || (() => true)}
                    onViewProfile={(p) => { setSelectedCatalogueItem(null); onSelectProvider(p); }}
                />
            )}

            <OrgDetailModal
                isOpen={Boolean(selectedOrgModal)}
                onClose={() => setSelectedOrgModal(null)}
                orgName={selectedOrgModal?.orgName}
                fullSkillCert={selectedOrgModal?.cert ? {
                    certificationName: selectedOrgModal.cert.certificationName,
                    issuingSchool: selectedOrgModal.cert.issuingSchool,
                    yearObtained: selectedOrgModal.cert.yearObtained,
                    licenseNumber: selectedOrgModal.cert.licenseNumber
                } : undefined}
            />
        </div>
    );
};

export default NikoSoko;
