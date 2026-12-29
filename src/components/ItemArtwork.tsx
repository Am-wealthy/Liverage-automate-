import type { ItemCategory } from '../types/studio';

interface ItemArtworkProps {
  category: ItemCategory;
  swatches: string[];
  className?: string;
}

export function ItemArtwork({ category, swatches, className = 'w-14 h-14' }: ItemArtworkProps) {
  const primary = swatches[0] || '#DCD6C9';
  const secondary = swatches[1] || '#3A3B40';
  const accent = swatches[2] || '#D99B26';

  return (
    <div
      className={`rounded-lg flex items-center justify-center shrink-0 border border-white/10 bg-[#1b1b22] ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="w-10 h-10" fill="none">
        {category === 'rug' && (
          <>
            <rect x="8" y="16" width="48" height="32" rx="2" fill={primary} />
            <rect x="13" y="21" width="38" height="22" stroke={secondary} strokeWidth="2" />
            <path d="M18 26H46M18 32H46M18 38H46" stroke={accent} strokeWidth="1.5" strokeDasharray="3 3" />
          </>
        )}
        {category === 'lamp' && (
          <>
            <path d="M22 52H40" stroke={secondary} strokeWidth="3" strokeLinecap="round" />
            <path d="M26 52V24C26 14 34 10 42 12C46 13 48 16 48 20" stroke={secondary} strokeWidth="2.5" strokeLinecap="round" />
            <path d="M39 22C39 17.5 42.6 15 47.5 15C52.4 15 56 17.5 56 22H39Z" fill={secondary} />
            <path d="M41 22H54L56 30H39L41 22Z" fill={accent} fillOpacity="0.28" />
          </>
        )}
        {category === 'art' && (
          <>
            <rect x="6" y="16" width="14" height="30" rx="1" fill={primary} stroke={secondary} strokeWidth="2" />
            <rect x="25" y="16" width="14" height="30" rx="1" fill={primary} stroke={secondary} strokeWidth="2" />
            <rect x="44" y="16" width="14" height="30" rx="1" fill={primary} stroke={secondary} strokeWidth="2" />
            <circle cx="13" cy="27" r="4" fill={secondary} />
            <path d="M29 38C29 32 35 32 35 38" stroke={secondary} strokeWidth="2" />
            <circle cx="32" cy="25" r="3" fill={accent} />
            <path d="M47 37L55 25" stroke={secondary} strokeWidth="2" />
          </>
        )}
        {category === 'plant' && (
          <>
            <path d="M24 41H40L37 54H27L24 41Z" fill={secondary} />
            <path d="M32 41V20" stroke="#4D6A46" strokeWidth="2.2" strokeLinecap="round" />
            <ellipse cx="24" cy="26" rx="8" ry="5" transform="rotate(-24 24 26)" fill={primary} />
            <ellipse cx="40" cy="24" rx="8" ry="5" transform="rotate(24 40 24)" fill="#587950" />
            <ellipse cx="32" cy="16" rx="6" ry="7" fill="#3E5C3A" />
          </>
        )}
        {category === 'curtains' && (
          <>
            <path d="M10 12H54" stroke={secondary} strokeWidth="2.5" strokeLinecap="round" />
            <path d="M12 13V52H26V13H12Z" fill={primary} />
            <path d="M17 13V52M21 13V52" stroke={secondary} strokeOpacity="0.28" strokeWidth="1.5" />
            <path d="M38 13V52H52V13H38Z" fill={primary} />
            <path d="M43 13V52M47 13V52" stroke={secondary} strokeOpacity="0.28" strokeWidth="1.5" />
          </>
        )}
        {category === 'pillows' && (
          <>
            <rect x="10" y="18" width="26" height="26" rx="5" fill={primary} stroke={secondary} strokeWidth="1.5" />
            <rect x="28" y="24" width="26" height="22" rx="5" fill={accent} stroke={secondary} strokeWidth="1.5" />
          </>
        )}
        {category === 'table' && (
          <>
            <rect x="10" y="34" width="44" height="6" rx="2" fill={primary} stroke={secondary} strokeWidth="1.5" />
            <rect x="16" y="25" width="18" height="9" rx="1" fill={secondary} />
            <rect x="38" y="20" width="9" height="14" rx="2" fill={accent} />
            <path d="M42.5 16V20" stroke="#F6C96E" strokeWidth="2" strokeLinecap="round" />
          </>
        )}
        {category === 'sideboard' && (
          <>
            <rect x="8" y="26" width="48" height="20" rx="2" fill={primary} stroke={secondary} strokeWidth="1.8" />
            <path d="M24 26V46M40 26V46" stroke={secondary} strokeWidth="1.5" />
            <path d="M14 46V53M50 46V53" stroke={secondary} strokeWidth="2.5" strokeLinecap="round" />
            <rect x="42" y="16" width="8" height="10" rx="1" fill={accent} />
          </>
        )}
        {category === 'lighting' && (
          <>
            <ellipse cx="32" cy="40" rx="10" ry="12" fill={primary} />
            <path d="M20 28L25 14H39L44 28H20Z" fill={accent} fillOpacity="0.9" stroke={secondary} strokeWidth="1.5" />
            <path d="M24 52H40" stroke={secondary} strokeWidth="2.5" strokeLinecap="round" />
          </>
        )}
        {category === 'decor' && (
          <>
            <circle cx="24" cy="32" r="10" fill={primary} />
            <circle cx="38" cy="24" r="9" fill={accent} fillOpacity="0.85" />
            <circle cx="36" cy="41" r="9" fill={secondary} />
          </>
        )}
      </svg>
    </div>
  );
}
