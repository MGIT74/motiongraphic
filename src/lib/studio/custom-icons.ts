/**
 * Icônes des animations sur mesure (réglage de type « icon »).
 * Tracés 24×24 en `currentColor` : l'animation les place dans un <svg viewBox="0 0 24 24">
 * et choisit la couleur (style color). Les mêmes tracés servent au sélecteur du Studio
 * et au bac à sable (window.MGS_ICONS).
 */
export interface CustomIcon {
  label: string;
  svg: string;
}

const S = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

export const CUSTOM_ICONS: Record<string, CustomIcon> = {
  message: { label: "Message", svg: '<path d="M12 4C7 4 3 7.2 3 11.2c0 2.3 1.3 4.3 3.4 5.6-.2 1.2-.8 2.3-1.7 3.2 1.9-.1 3.6-.8 4.9-1.9.8.2 1.6.3 2.4.3 5 0 9-3.2 9-7.2S17 4 12 4z" fill="currentColor"/>' },
  mail: { label: "Mail", svg: `<rect x="3.5" y="6" width="17" height="12" rx="2.5" ${S}/><path d="M4.5 7.5l7.5 5.5 7.5-5.5" ${S}/>` },
  card: { label: "Paiement", svg: `<rect x="3.5" y="6" width="17" height="12" rx="2.5" ${S}/><path d="M3.5 10h17M6.5 14.5h4" ${S}/>` },
  bell: { label: "Cloche", svg: `<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" ${S}/><path d="M10 20.5a2 2 0 0 0 4 0" ${S}/>` },
  calendar: { label: "Calendrier", svg: `<rect x="4" y="5.5" width="16" height="14" rx="2.5" ${S}/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" ${S}/>` },
  check: { label: "Validé", svg: `<circle cx="12" cy="12" r="8.5" ${S}/><path d="M8 12.3l2.6 2.6L16.2 9.3" ${S}/>` },
  star: { label: "Étoile", svg: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor"/>' },
  heart: { label: "Cœur", svg: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" fill="currentColor"/>' },
  cart: { label: "Panier", svg: `<path d="M3.5 4.5h2.2l2 10.5h9.6l1.8-7.5H7" ${S}/><circle cx="9.5" cy="19" r="1.4" fill="currentColor"/><circle cx="16.5" cy="19" r="1.4" fill="currentColor"/>` },
  play: { label: "Lecture", svg: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>' },
  video: { label: "Vidéo", svg: `<rect x="3" y="6" width="13" height="12" rx="2.5" ${S}/><path d="M16 10.5l5-3v9l-5-3" ${S}/>` },
  camera: { label: "Photo", svg: `<path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10H4z" ${S}/><circle cx="12" cy="13.3" r="3.3" ${S}/>` },
  music: { label: "Musique", svg: `<path d="M9 17.5V6l10-2v11.5" ${S}/><circle cx="6.8" cy="17.5" r="2.3" fill="currentColor"/><circle cx="16.8" cy="15.5" r="2.3" fill="currentColor"/>` },
  phone: { label: "Appel", svg: '<path d="M6.6 3.8l2.8-.3 1.6 4.2-2 1.3a10.5 10.5 0 0 0 5.9 5.9l1.3-2 4.2 1.6-.3 2.8a2.2 2.2 0 0 1-2.4 1.9C10.9 18.5 5.5 13.1 4.8 6.2a2.2 2.2 0 0 1 1.8-2.4z" fill="currentColor"/>' },
  user: { label: "Personne", svg: `<circle cx="12" cy="8.5" r="3.8" ${S}/><path d="M4.5 20a7.5 7.5 0 0 1 15 0" ${S}/>` },
  chart: { label: "Statistiques", svg: `<path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" ${S}/>` },
  sparkles: { label: "IA", svg: '<path d="M11 3l1.6 4.6L17 9.2l-4.4 1.6L11 15.5l-1.6-4.7L5 9.2l4.4-1.6zM18 13l.8 2.2 2.2.8-2.2.8L18 19l-.8-2.2-2.2-.8 2.2-.8z" fill="currentColor"/>' },
  download: { label: "Export", svg: `<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" ${S}/>` },
  globe: { label: "Site web", svg: `<circle cx="12" cy="12" r="8.5" ${S}/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z" ${S}/>` },
  motiongraphic: {
    label: "MotionGraphic",
    svg: '<g fill="currentColor"><rect x="3.4" y="7.5" width="1.6" height="9" rx=".8"/><rect x="5.9" y="9.2" width="1.6" height="7.3" rx=".8"/><rect x="8.4" y="11" width="1.6" height="5.5" rx=".8"/><rect x="10.9" y="12.8" width="1.6" height="3.7" rx=".8" opacity=".85"/><rect x="13.4" y="11" width="1.6" height="5.5" rx=".8"/><rect x="15.9" y="9.2" width="1.6" height="7.3" rx=".8"/><rect x="18.4" y="7.5" width="1.6" height="9" rx=".8"/></g>',
  },
};

export const CUSTOM_ICON_KEYS = Object.keys(CUSTOM_ICONS);
