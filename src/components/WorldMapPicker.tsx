import { useRef, useState } from "react";

/**
 * Lightweight world-map picker. Click anywhere on the map to pick a (lat, lon).
 * Uses an equirectangular projection (lat: -90 bottom..90 top, lon: -180 left..180 right).
 * Pure SVG — no external map library needed, so it works in SSR + offline previews.
 */
export function WorldMapPicker({
  onPick,
  initial,
}: {
  onPick: (coords: { lat: number; lon: number; label: string }) => void;
  initial?: { lat: number; lon: number } | null;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [marker, setMarker] = useState<{ lat: number; lon: number } | null>(initial ?? null);

  const VIEW_W = 1000;
  const VIEW_H = 500;

  function project(lat: number, lon: number) {
    const x = ((lon + 180) / 360) * VIEW_W;
    const y = ((90 - lat) / 180) * VIEW_H;
    return { x, y };
  }

  function unproject(x: number, y: number) {
    const lon = (x / VIEW_W) * 360 - 180;
    const lat = 90 - (y / VIEW_H) * 180;
    return { lat, lon };
  }

  function handleClick(e: React.MouseEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * VIEW_W;
    const y = ((e.clientY - rect.top) / rect.height) * VIEW_H;
    const { lat, lon } = unproject(x, y);
    setMarker({ lat, lon });
  }

  const markerPos = marker ? project(marker.lat, marker.lon) : null;

  // Major world cities for quick orientation
  const cities = [
    { name: "Berlin", lat: 52.52, lon: 13.405 },
    { name: "London", lat: 51.5074, lon: -0.1278 },
    { name: "NYC", lat: 40.7128, lon: -74.006 },
    { name: "São Paulo", lat: -23.5505, lon: -46.6333 },
    { name: "Lagos", lat: 6.5244, lon: 3.3792 },
    { name: "Cape Town", lat: -33.9249, lon: 18.4241 },
    { name: "Mumbai", lat: 19.076, lon: 72.8777 },
    { name: "Tokyo", lat: 35.6762, lon: 139.6503 },
    { name: "Sydney", lat: -33.8688, lon: 151.2093 },
    { name: "LA", lat: 34.0522, lon: -118.2437 },
  ];

  // Extended reference list used only for the nearest-city estimate label.
  const refCities = [
    ...cities,
    { name: "Paris", lat: 48.8566, lon: 2.3522 },
    { name: "Madrid", lat: 40.4168, lon: -3.7038 },
    { name: "Rome", lat: 41.9028, lon: 12.4964 },
    { name: "Istanbul", lat: 41.0082, lon: 28.9784 },
    { name: "Moscow", lat: 55.7558, lon: 37.6173 },
    { name: "Dubai", lat: 25.2048, lon: 55.2708 },
    { name: "Cairo", lat: 30.0444, lon: 31.2357 },
    { name: "Nairobi", lat: -1.2921, lon: 36.8219 },
    { name: "Beijing", lat: 39.9042, lon: 116.4074 },
    { name: "Shanghai", lat: 31.2304, lon: 121.4737 },
    { name: "Singapore", lat: 1.3521, lon: 103.8198 },
    { name: "Bangkok", lat: 13.7563, lon: 100.5018 },
    { name: "Jakarta", lat: -6.2088, lon: 106.8456 },
    { name: "Seoul", lat: 37.5665, lon: 126.978 },
    { name: "Toronto", lat: 43.6532, lon: -79.3832 },
    { name: "Mexico City", lat: 19.4326, lon: -99.1332 },
    { name: "Buenos Aires", lat: -34.6037, lon: -58.3816 },
    { name: "Lima", lat: -12.0464, lon: -77.0428 },
    { name: "Chicago", lat: 41.8781, lon: -87.6298 },
    { name: "Vancouver", lat: 49.2827, lon: -123.1207 },
    { name: "Stockholm", lat: 59.3293, lon: 18.0686 },
    { name: "Oslo", lat: 59.9139, lon: 10.7522 },
    { name: "Amsterdam", lat: 52.3676, lon: 4.9041 },
    { name: "Vienna", lat: 48.2082, lon: 16.3738 },
    { name: "Athens", lat: 37.9838, lon: 23.7275 },
    { name: "Lisbon", lat: 38.7223, lon: -9.1393 },
    { name: "Auckland", lat: -36.8485, lon: 174.7633 },
    { name: "Honolulu", lat: 21.3069, lon: -157.8583 },
  ];

  function nearestCity(lat: number, lon: number) {
    const toRad = (x: number) => (x * Math.PI) / 180;
    let best: { name: string; km: number } | null = null;
    for (const c of refCities) {
      const dLat = toRad(c.lat - lat);
      const dLon = toRad(c.lon - lon);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat)) * Math.cos(toRad(c.lat)) * Math.sin(dLon / 2) ** 2;
      const km = 2 * 6371 * Math.asin(Math.sqrt(a));
      if (!best || km < best.km) best = { name: c.name, km };
    }
    return best;
  }

  const estimate = marker ? nearestCity(marker.lat, marker.lon) : null;

  function confirm() {
    if (!marker) return;
    const label = estimate
      ? `Near ${estimate.name} (${marker.lat.toFixed(2)}, ${marker.lon.toFixed(2)})`
      : `Pin (${marker.lat.toFixed(2)}, ${marker.lon.toFixed(2)})`;
    onPick({
      lat: +marker.lat.toFixed(4),
      lon: +marker.lon.toFixed(4),
      label,
    });
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        onClick={handleClick}
        className="block h-auto w-full cursor-crosshair select-none"
        role="img"
        aria-label="Click on the map to pick a location"
      >
        {/* Ocean */}
        <rect width={VIEW_W} height={VIEW_H} fill="oklch(0.22 0.04 250)" />
        {/* Stylized continents (rough silhouettes — orientation only) */}
        <g fill="oklch(0.32 0.04 158)" stroke="oklch(0.4 0.05 158)" strokeWidth="1">
          {/* North America */}
          <path d="M 80,80 L 230,70 L 290,130 L 260,190 L 200,230 L 160,260 L 110,240 L 90,190 L 60,140 Z" />
          {/* Central America */}
          <path d="M 200,230 L 240,260 L 260,300 L 240,310 L 215,290 L 200,260 Z" />
          {/* South America */}
          <path d="M 260,300 L 320,310 L 340,360 L 325,420 L 290,455 L 270,440 L 260,400 L 255,350 Z" />
          {/* Greenland */}
          <path d="M 320,60 L 380,55 L 395,90 L 365,115 L 335,100 Z" />
          {/* Europe */}
          <path d="M 470,90 L 555,80 L 580,110 L 565,150 L 525,165 L 490,150 L 465,125 Z" />
          {/* Africa */}
          <path d="M 490,170 L 590,165 L 615,220 L 605,290 L 575,355 L 545,375 L 515,355 L 495,300 L 485,235 Z" />
          {/* Middle East / Arabia */}
          <path d="M 600,180 L 650,180 L 665,225 L 640,255 L 610,240 L 600,210 Z" />
          {/* Asia (large) */}
          <path d="M 580,80 L 800,75 L 870,110 L 880,160 L 840,200 L 790,210 L 740,200 L 700,180 L 660,170 L 620,150 L 590,120 Z" />
          {/* India */}
          <path d="M 720,200 L 760,205 L 760,260 L 735,275 L 720,250 Z" />
          {/* Southeast Asia */}
          <path d="M 800,220 L 850,225 L 870,260 L 850,285 L 815,275 L 800,250 Z" />
          {/* Australia */}
          <path d="M 830,340 L 910,335 L 925,380 L 895,405 L 850,400 L 825,375 Z" />
          {/* Antarctica */}
          <path d="M 50,470 L 950,470 L 950,498 L 50,498 Z" />
          {/* UK / Ireland */}
          <path d="M 460,100 L 478,95 L 480,118 L 465,125 Z" />
          {/* Japan */}
          <path d="M 880,160 L 895,155 L 905,180 L 895,200 L 882,190 Z" />
          {/* Madagascar */}
          <path d="M 615,310 L 625,310 L 628,345 L 618,350 Z" />
        </g>

        {/* Equator + prime meridian (subtle) */}
        <line x1="0" y1={VIEW_H / 2} x2={VIEW_W} y2={VIEW_H / 2} stroke="oklch(0.45 0.02 250)" strokeWidth="0.5" strokeDasharray="4 6" opacity="0.5" />
        <line x1={VIEW_W / 2} y1="0" x2={VIEW_W / 2} y2={VIEW_H} stroke="oklch(0.45 0.02 250)" strokeWidth="0.5" strokeDasharray="4 6" opacity="0.5" />

        {/* City reference dots */}
        {cities.map((c) => {
          const p = project(c.lat, c.lon);
          return (
            <g key={c.name}>
              <circle cx={p.x} cy={p.y} r="2.5" fill="oklch(0.8 0.05 250)" opacity="0.8" />
              <text x={p.x + 5} y={p.y - 4} fontSize="10" fill="oklch(0.85 0.03 250)" opacity="0.85">
                {c.name}
              </text>
            </g>
          );
        })}

        {/* Picked marker */}
        {markerPos && (
          <g>
            <circle cx={markerPos.x} cy={markerPos.y} r="14" fill="oklch(0.7 0.17 158)" opacity="0.25">
              <animate attributeName="r" values="10;18;10" dur="1.6s" repeatCount="indefinite" />
            </circle>
            <circle cx={markerPos.x} cy={markerPos.y} r="6" fill="oklch(0.75 0.18 158)" stroke="white" strokeWidth="2" />
          </g>
        )}
      </svg>
      <div className="flex flex-col gap-2 border-t border-border bg-card px-3 py-2 text-[11px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        {!marker ? (
          <span>Click anywhere on the map to drop a pin and preview the location.</span>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-foreground">
              {marker.lat.toFixed(4)}°, {marker.lon.toFixed(4)}°
            </span>
            {estimate && (
              <span className="text-muted-foreground">
                · near <span className="font-medium text-foreground">{estimate.name}</span>
                <span className="ml-1 opacity-70">(~{Math.round(estimate.km).toLocaleString()} km)</span>
              </span>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={confirm}
          disabled={!marker}
          className="self-start rounded-md bg-gradient-brand px-3 py-1.5 text-[11px] font-semibold text-brand-foreground shadow-elevated disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
        >
          Confirm location
        </button>
      </div>
    </div>
  );
}