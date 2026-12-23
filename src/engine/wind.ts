import { Coord, WindSettings } from '../types';

export const DEFAULT_WIND: WindSettings = {
  speed: 0,
  direction: 0,
};

export const MIN_WIND_ENERGY_FACTOR = 0.75;
export const MAX_WIND_ENERGY_FACTOR = 1.8;
const MAX_WIND_SPEED_MS = 20;

/**
 * Computes a safe, bounded energy multiplier for moving from `u` to `v` under `wind`.
 * - Wind `direction` is meteorological ("blowing FROM degrees"):
 *   0° = from North (pushes South: +y), 90° = from East (pushes West: -x),
 *   180° = from South (pushes North: -y), 270° = from West (pushes East: +x).
 * - Headwind increases energy cost (up to 1.8x at 20 m/s).
 * - Tailwind lowers energy cost (down to 0.75x at 20 m/s).
 * - Always finite and strictly clamped to [0.75, 1.80].
 * - Never modifies geometric A* routing or PathCache.
 */
export function windEnergyMultiplier(u: Coord, v: Coord, wind?: WindSettings): number {
  if (!wind || !Number.isFinite(wind.speed) || wind.speed <= 0) return 1.0;

  const dx = v.x - u.x;
  const dy = v.y - u.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return 1.0;

  const dir = Number.isFinite(wind.direction) ? wind.direction : 0;
  // Wind blows TOWARD (dir + 180)° in screen grid coordinates (+x = East, +y = South)
  const rad = ((dir + 180) * Math.PI) / 180;
  const wx = Math.sin(rad);
  const wy = -Math.cos(rad);

  // alignment = +1 (pure tailwind), -1 (pure headwind), 0 (crosswind)
  const alignment = (dx / len) * wx + (dy / len) * wy;
  const strength = Math.max(0, Math.min(1, wind.speed / MAX_WIND_SPEED_MS));

  // Pure headwind adds up to +80% energy; pure tailwind saves up to -25% energy
  const raw = alignment >= 0 ? 1 - 0.25 * strength * alignment : 1 + 0.8 * strength * -alignment;
  if (!Number.isFinite(raw)) return 1.0;
  return Math.max(MIN_WIND_ENERGY_FACTOR, Math.min(MAX_WIND_ENERGY_FACTOR, raw));
}

/**
 * Post-path energy modifier applied to a single step along an already-computed A* path.
 */
export function applyWindToLegEnergy(cells: Coord[], baseEnergy: number, stepCosts: number[], wind?: WindSettings): number {
  if (!wind || wind.speed <= 0 || cells.length <= 1) return baseEnergy;
  let total = 0;
  for (let i = 0; i < cells.length - 1; i++) {
    total += stepCosts[i] * windEnergyMultiplier(cells[i], cells[i + 1], wind);
  }
  return Number.isFinite(total) ? total : baseEnergy;
}

/**
 * Human-readable cardinal label for a meteorological wind direction (0..359°).
 */
export function windDirectionLabel(deg: number): string {
  const norm = ((Math.round(deg) % 360) + 360) % 360;
  const labels = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(norm / 45) % 8;
  return labels[idx];
}
