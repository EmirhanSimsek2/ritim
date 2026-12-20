/** Theme-aware inline SVG brand mark matching the Concept 3 cadence-bars favicon. */
export default function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="100%" height="100%">
        <rect x="16" y="26" width="8" height="22" rx="4" fill="currentColor" fillOpacity="0.62" />
        <rect x="28" y="16" width="8" height="32" rx="4" fill="currentColor" />
        <rect x="40" y="21" width="8" height="15" rx="4" fill="currentColor" />
        <circle cx="44" cy="44" r="4" fill="currentColor" fillOpacity="0.62" />
      </svg>
    </span>
  );
}
