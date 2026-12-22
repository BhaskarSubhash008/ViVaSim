import { Coord, GridCell } from '../types';
import { CLIMB_ENERGY_ALPHA, GRID_HEIGHT, GRID_WIDTH } from './constants';

export interface CachedPathResult {
  cells: Coord[]; // includes start and goal
  distanceCells: number; // cells.length - 1
  rawWeightedCost: number; // sum of stepCost (multiply by drone.consumptionRate for energy)
}

export interface PathResult extends CachedPathResult {
  energyCost: number;
}

interface HeapNode {
  x: number;
  y: number;
  g: number;
  h: number;
  f: number;
}

function compareNodes(a: HeapNode, b: HeapNode): number {
  if (a.f !== b.f) return a.f - b.f;
  if (a.h !== b.h) return a.h - b.h;
  if (a.y !== b.y) return a.y - b.y;
  return a.x - b.x;
}

class MinHeap {
  private data: HeapNode[] = [];

  get size(): number {
    return this.data.length;
  }

  push(node: HeapNode): void {
    this.data.push(node);
    this.bubbleUp(this.data.length - 1);
  }

  pop(): HeapNode | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (compareNodes(this.data[i], this.data[parent]) < 0) {
        const tmp = this.data[i];
        this.data[i] = this.data[parent];
        this.data[parent] = tmp;
        i = parent;
      } else {
        break;
      }
    }
  }

  private sinkDown(idx: number): void {
    let i = idx;
    const n = this.data.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && compareNodes(this.data[left], this.data[smallest]) < 0) {
        smallest = left;
      }
      if (right < n && compareNodes(this.data[right], this.data[smallest]) < 0) {
        smallest = right;
      }
      if (smallest !== i) {
        const tmp = this.data[i];
        this.data[i] = this.data[smallest];
        this.data[smallest] = tmp;
        i = smallest;
      } else {
        break;
      }
    }
  }
}

const CARDINAL_DIRS: readonly [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export function cellStepCost(u: GridCell, v: GridCell): number {
  return 1 + CLIMB_ENERGY_ALPHA * (Math.max(0, v.altitude - u.altitude) / 100);
}

export class PathCache {
  private cache = new Map<string, CachedPathResult | null>();
  private gridVersion = -1;

  findPathRaw(
    grid: GridCell[][],
    gridVersion: number,
    start: Coord,
    goal: Coord,
    peakAltitude: number,
    blockedCell?: Coord
  ): CachedPathResult | null {
    if (this.gridVersion !== gridVersion) {
      this.cache.clear();
      this.gridVersion = gridVersion;
    }

    // Use cache only when no temporary detour block is active
    const useCache = !blockedCell;
    const cacheKey = useCache
      ? `${gridVersion}|${peakAltitude}|${start.x},${start.y}|${goal.x},${goal.y}`
      : '';

    if (useCache && this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    const result = computeAStar(grid, start, goal, peakAltitude, blockedCell);
    if (useCache) {
      this.cache.set(cacheKey, result);
    }
    return result;
  }

  findPath(
    grid: GridCell[][],
    gridVersion: number,
    start: Coord,
    goal: Coord,
    peakAltitude: number,
    consumptionRate: number,
    blockedCell?: Coord
  ): PathResult | null {
    const raw = this.findPathRaw(grid, gridVersion, start, goal, peakAltitude, blockedCell);
    if (!raw) return null;
    return {
      ...raw,
      energyCost: raw.rawWeightedCost * consumptionRate,
    };
  }
}

function computeAStar(
  grid: GridCell[][],
  start: Coord,
  goal: Coord,
  peakAltitude: number,
  blockedCell?: Coord
): CachedPathResult | null {
  if (
    start.x < 0 ||
    start.x >= GRID_WIDTH ||
    start.y < 0 ||
    start.y >= GRID_HEIGHT ||
    goal.x < 0 ||
    goal.x >= GRID_WIDTH ||
    goal.y < 0 ||
    goal.y >= GRID_HEIGHT
  ) {
    return null;
  }

  const startCell = grid[start.y][start.x];
  if (startCell.isNoFlyZone || startCell.altitude > peakAltitude) {
    return null;
  }

  const goalCell = grid[goal.y][goal.x];
  if (goalCell.isNoFlyZone || goalCell.altitude > peakAltitude) {
    return null;
  }
  if (blockedCell && blockedCell.x === goal.x && blockedCell.y === goal.y) {
    return null;
  }

  if (start.x === goal.x && start.y === goal.y) {
    return {
      cells: [{ x: start.x, y: start.y }],
      distanceCells: 0,
      rawWeightedCost: 0,
    };
  }

  const totalCells = GRID_WIDTH * GRID_HEIGHT;
  const gScore = new Float64Array(totalCells);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(totalCells);
  cameFrom.fill(-1);
  const closed = new Uint8Array(totalCells);

  const startIdx = start.y * GRID_WIDTH + start.x;
  const goalIdx = goal.y * GRID_WIDTH + goal.x;
  gScore[startIdx] = 0;

  const h0 = Math.abs(start.x - goal.x) + Math.abs(start.y - goal.y);
  const open = new MinHeap();
  open.push({ x: start.x, y: start.y, g: 0, h: h0, f: h0 });

  while (open.size > 0) {
    const cur = open.pop()!;
    const curIdx = cur.y * GRID_WIDTH + cur.x;

    if (closed[curIdx]) continue;
    closed[curIdx] = 1;

    if (curIdx === goalIdx) {
      const cells: Coord[] = [];
      let trace = goalIdx;
      while (trace !== -1) {
        cells.push({ x: trace % GRID_WIDTH, y: Math.floor(trace / GRID_WIDTH) });
        if (trace === startIdx) break;
        trace = cameFrom[trace];
      }
      cells.reverse();
      return {
        cells,
        distanceCells: cells.length - 1,
        rawWeightedCost: gScore[goalIdx],
      };
    }

    const uCell = grid[cur.y][cur.x];

    for (let d = 0; d < 4; d++) {
      const nx = cur.x + CARDINAL_DIRS[d][0];
      const ny = cur.y + CARDINAL_DIRS[d][1];
      if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) continue;

      const nIdx = ny * GRID_WIDTH + nx;
      if (closed[nIdx]) continue;

      if (blockedCell && blockedCell.x === nx && blockedCell.y === ny) continue;

      const vCell = grid[ny][nx];
      if (vCell.isNoFlyZone || vCell.altitude > peakAltitude) continue;

      const step = cellStepCost(uCell, vCell);
      const tentativeG = cur.g + step;

      if (tentativeG < gScore[nIdx]) {
        gScore[nIdx] = tentativeG;
        cameFrom[nIdx] = curIdx;
        const h = Math.abs(nx - goal.x) + Math.abs(ny - goal.y);
        open.push({ x: nx, y: ny, g: tentativeG, h, f: tentativeG + h });
      }
    }
  }

  return null;
}
