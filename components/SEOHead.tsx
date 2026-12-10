import React, { useEffect } from 'react';
import type { ServiceProvider, CatalogueItem } from '../types';

interface SEOHeadProps {
    provider?: ServiceProvider | null;
    item?: CatalogueItem | null;
    customTitle?: string;
    customDescription?: string;
}

const SITE_URL = 'https://nikosoko.com';
const DEFAULT_TITLE = 'NikoSoko - Skilled professionals near you in Kenya';
const DEFAULT_DESCRIPTION = 'Find electricians, plumbers and other skilled people near you. See ratings and Sacco or training-centre verification before you call or book.';
const DEFAULT_IMAGE = `${SITE_URL}/images/nikosoko-share-ticket.jpg`;

const setMeta = (selector: string, attr: 'name' | 'property', key: string, value: string) => {
    let el = document.querySelector(selector);
    if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
    }
    el.setAttribute('content', value);
};

const absoluteImage = (url?: string): string | null => {
    if (!url) return null;
    if (url.startsWith('/uploads/') || url.startsWith('/images/')) return `${SITE_URL}${url}`;
    return /^https:\/\//i.test(url) ? url : null;
};

/**
 * Keeps the tab title and share tags in step with what is on screen as people move around the app.
 * Search engines and link previews get these tags (and structured data) from the server already filled in for
 * the address they open, in seoPages.ts; this only follows the app after it starts.
 */
export const SEOHead: React.FC<SEOHeadProps> = ({ provider, item, customTitle, customDescription }) => {
    useEffect(() => {
        let title = DEFAULT_TITLE;
        let description = DEFAULT_DESCRIPTION;
        let url = `${SITE_URL}/`;
        let image = DEFAULT_IMAGE;

        if (provider) {
            const count = Number(provider.ratingCount) || 0;
            const place = provider.location ? `${provider.service} in ${provider.location}` : provider.service;
            title = `${provider.name} - ${place} | NikoSoko`;
            description = [
                `${provider.name}, ${place}.`,
                count > 0 ? `Rated ${Number(provider.rating).toFixed(1)} out of 5 from ${count} review${count === 1 ? '' : 's'}.` : '',
                provider.about || provider.bio || '',
            ].filter(Boolean).join(' ').slice(0, 300);
            url = `${SITE_URL}/profile/${encodeURIComponent(provider.id)}`;
            image = absoluteImage(provider.avatarUrl) || DEFAULT_IMAGE;
        } else if (item) {
            title = `${item.title} - ${item.price} | NikoSoko`;
            description = `${item.title} (${item.category}) offered at ${item.price}. ${item.description}`;
            image = absoluteImage(item.imageUrls?.[0]) || DEFAULT_IMAGE;
        } else if (customTitle) {
            title = customTitle;
            description = customDescription || description;
        }

        document.title = title;
        setMeta('meta[name="description"]', 'name', 'description', description);
        setMeta('meta[property="og:title"]', 'property', 'og:title', title);
        setMeta('meta[property="og:description"]', 'property', 'og:description', description);
        setMeta('meta[property="og:image"]', 'property', 'og:image', image);
        setMeta('meta[property="og:url"]', 'property', 'og:url', url);

        let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        if (!canonical) {
            canonical = document.createElement('link');
            canonical.rel = 'canonical';
            document.head.appendChild(canonical);
        }
        canonical.href = url;

        // Older versions added their own structured data here; the server's copy is the one that counts now.
        document.getElementById('google-schema-jsonld')?.remove();
    }, [provider, item, customTitle, customDescription]);

    return null;
};

export default SEOHead;
