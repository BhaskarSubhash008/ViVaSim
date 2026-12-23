import { GridCell, Region } from '../types';
import { GRID_HEIGHT, GRID_WIDTH, NFZ_REGION_ID } from './constants';

export interface LocationSuggestion {
  label: string;
  sublabel: string;
  lat: number;
  lng: number;
}

export interface GeocodeResult {
  lat: number;
  lng: number;
  displayName: string;
}

export interface TerrainGridResult {
  regions: Region[];
  grid: GridCell[][];
  minElev: number;
  maxElev: number;
  providerUsed: 'open-meteo' | 'google';
}

const SAMPLE_DIM = 10; // 10×10 = 100 points in a single HTTP request

const COORD_PAIR_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

/**
 * Fast, free, zero-key type-ahead location autocomplete powered by Photon (OpenStreetMap).
 */
export async function searchLocations(
  query: string,
  signal?: AbortSignal
): Promise<LocationSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2 || COORD_PAIR_RE.test(trimmed)) {
    return [];
  }

  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=5`;
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          city?: string;
          county?: string;
          state?: string;
          country?: string;
        };
      }>;
    };
    if (!Array.isArray(data.features)) return [];

    const suggestions: LocationSuggestion[] = [];
    for (const f of data.features) {
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const [lng, lat] = coords;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const p = f.properties ?? {};
      const label = p.name || p.city || p.county || p.state || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      const parts = [p.city, p.county, p.state, p.country].filter(
        (part, idx, arr): part is string =>
          Boolean(part) && part !== label && arr.indexOf(part) === idx
      );
      suggestions.push({
        label,
        sublabel: parts.join(', ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
      });
    }
    return suggestions;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return [];
    return [];
  }
}

/**
 * Resolves a user location string to (lat, lng).
 * Supports raw "lat, lng" coordinate strings directly without calling Nominatim.
 */
export async function geocodeLocation(query: string): Promise<GeocodeResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error('Please enter a location name or "lat, lng" coordinates.');
  }

  const coordMatch = trimmed.match(COORD_PAIR_RE);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new Error('Coordinates out of valid range (lat -90..90, lng -180..180).');
    }
    return {
      lat,
      lng,
      displayName: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  }

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Geocoding failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as Array<{ lat: string; lon: string; display_name: string }>;
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(`No location found for "${trimmed}".`);
  }
  return {
    lat: Number(data[0].lat),
    lng: Number(data[0].lon),
    displayName: data[0].display_name,
  };
}

/**
 * Bilinearly interpolates a 2D elevation sample matrix at normalized coordinates (u, v) in [0..1].
 */
export function bilinearSample(samples: number[][], u: number, v: number): number {
  const rows = samples.length;
  const cols = samples[0]?.length ?? 0;
  if (rows === 0 || cols === 0) return 0;

  const gx = Math.max(0, Math.min(1, u)) * (cols - 1);
  const gy = Math.max(0, Math.min(1, v)) * (rows - 1);

  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);

  const fx = gx - x0;
  const fy = gy - y0;

  const q00 = samples[y0][x0];
  const q10 = samples[y0][x1];
  const q01 = samples[y1][x0];
  const q11 = samples[y1][x1];

  const top = q00 * (1 - fx) + q10 * fx;
  const bottom = q01 * (1 - fx) + q11 * fx;
  return top * (1 - fy) + bottom * fy;
}

async function fetchOpenMeteoElevations(lats: number[], lngs: number[]): Promise<number[]> {
  const latCsv = lats.map((v) => v.toFixed(5)).join(',');
  const lngCsv = lngs.map((v) => v.toFixed(5)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${latCsv}&longitude=${lngCsv}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Open-Meteo elevation request failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { elevation?: number[] };
  if (!Array.isArray(data.elevation) || data.elevation.length !== lats.length) {
    throw new Error('Unexpected elevation response format from Open-Meteo.');
  }
  return data.elevation.map((e) => (Number.isFinite(e) ? e : 0));
}

async function fetchGoogleElevationsIfAvailable(lats: number[], lngs: number[]): Promise<number[] | null> {
  const apiKey = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return null;

  const win = globalThis as unknown as {
    google?: {
      maps?: {
        ElevationService?: new () => {
          getElevationForLocations: (
            req: { locations: Array<{ lat: number; lng: number }> },
            cb: (results: Array<{ elevation: number }> | null, status: string) => void
          ) => void;
        };
      };
    };
  };

  if (!win.google?.maps?.ElevationService) return null;

  try {
    const service = new win.google.maps.ElevationService();
    const locations = lats.map((lat, i) => ({ lat, lng: lngs[i] }));
    return await new Promise<number[]>((resolve, reject) => {
      service.getElevationForLocations({ locations }, (results, status) => {
        if (status === 'OK' && results && results.length === locations.length) {
          resolve(results.map((r) => (Number.isFinite(r.elevation) ? r.elevation : 0)));
        } else {
          reject(new Error(`Google Elevation status: ${status}`));
        }
      });
    });
  } catch {
    return null;
  }
}

/**
 * Fetches a real-world terrain elevation grid centered at (centerLat, centerLng)
 * spanning `rangeKm × rangeKm`, normalizes altitudes relative to the lowest point (0m AGL),
 * and converts the 10×10 sample matrix into a 50×50 GridCell[][] + 5 elevation Region bands.
 */
export async function fetchTerrainGrid(
  centerLat: number,
  centerLng: number,
  rangeKm: number,
  provider: 'open-meteo' | 'google' = 'open-meteo'
): Promise<TerrainGridResult> {
  const halfKm = Math.max(0.5, rangeKm) / 2;
  const cosLat = Math.max(0.1, Math.cos((centerLat * Math.PI) / 180));
  const latDelta = halfKm / 111.32;
  const lngDelta = halfKm / (111.32 * cosLat);

  const lats: number[] = [];
  const lngs: number[] = [];
  for (let row = 0; row < SAMPLE_DIM; row++) {
    // North at top (row 0 = maxLat)
    const lat = centerLat + latDelta - (row / (SAMPLE_DIM - 1)) * (2 * latDelta);
    for (let col = 0; col < SAMPLE_DIM; col++) {
      const lng = centerLng - lngDelta + (col / (SAMPLE_DIM - 1)) * (2 * lngDelta);
      lats.push(lat);
      lngs.push(lng);
    }
  }

  let flatElevations: number[] | null = null;
  let providerUsed: 'open-meteo' | 'google' = 'open-meteo';

  if (provider === 'google') {
    flatElevations = await fetchGoogleElevationsIfAvailable(lats, lngs);
    if (flatElevations) providerUsed = 'google';
  }

  if (!flatElevations) {
    flatElevations = await fetchOpenMeteoElevations(lats, lngs);
    providerUsed = 'open-meteo';
  }

  // Reshape to 10×10 matrix
  const samples: number[][] = [];
  let minElev = Infinity;
  let maxElev = -Infinity;
  for (let r = 0; r < SAMPLE_DIM; r++) {
    const row: number[] = [];
    for (let c = 0; c < SAMPLE_DIM; c++) {
      const val = flatElevations[r * SAMPLE_DIM + c];
      if (val < minElev) minElev = val;
      if (val > maxElev) maxElev = val;
      row.push(val);
    }
    samples.push(row);
  }
  if (!Number.isFinite(minElev)) minElev = 0;
  if (!Number.isFinite(maxElev)) maxElev = 0;
  const span = Math.max(1, maxElev - minElev);

  const regions: Region[] = [
    {
      id: 'elev-1',
      name: 'Valley (Low)',
      color: '#1e3a5f',
      altitude: Math.round(span * 0.1),
      isNoFlyZone: false,
    },
    {
      id: 'elev-2',
      name: 'Low Rise',
      color: '#2f5d50',
      altitude: Math.round(span * 0.3),
      isNoFlyZone: false,
    },
    {
      id: 'elev-3',
      name: 'Mid Ridge',
      color: '#4d6b3c',
      altitude: Math.round(span * 0.5),
      isNoFlyZone: false,
    },
    {
      id: 'elev-4',
      name: 'High Terrain',
      color: '#8a5a2b',
      altitude: Math.round(span * 0.7),
      isNoFlyZone: false,
    },
    {
      id: 'elev-5',
      name: 'Peak',
      color: '#a13d2d',
      altitude: Math.round(span * 0.9),
      isNoFlyZone: false,
    },
    {
      id: NFZ_REGION_ID,
      name: 'No-Fly Zone',
      color: '#ef4444',
      altitude: 0,
      isNoFlyZone: true,
    },
  ];

  const grid: GridCell[][] = [];
  for (let y = 0; y < GRID_HEIGHT; y++) {
    const v = GRID_HEIGHT > 1 ? y / (GRID_HEIGHT - 1) : 0;
    const row: GridCell[] = [];
    for (let x = 0; x < GRID_WIDTH; x++) {
      const u = GRID_WIDTH > 1 ? x / (GRID_WIDTH - 1) : 0;
      const rawElev = bilinearSample(samples, u, v);
      const relAlt = Math.max(0, Math.round(rawElev - minElev));
      const frac = relAlt / span;
      let regionId = 'elev-1';
      if (frac >= 0.8) regionId = 'elev-5';
      else if (frac >= 0.6) regionId = 'elev-4';
      else if (frac >= 0.4) regionId = 'elev-3';
      else if (frac >= 0.2) regionId = 'elev-2';

      row.push({
        x,
        y,
        regionId,
        altitude: relAlt,
        isNoFlyZone: false,
      });
    }
    grid.push(row);
  }

  return {
    regions,
    grid,
    minElev: Math.round(minElev),
    maxElev: Math.round(maxElev),
    providerUsed,
  };
}
