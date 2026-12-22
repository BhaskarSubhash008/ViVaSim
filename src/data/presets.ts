import { Coord, Drone, GridCell, Region, Task } from '../types';
import { GRID_HEIGHT, GRID_WIDTH, NFZ_REGION_ID } from '../engine/constants';

export const PRESET_DEPOT: Coord = { x: 2, y: 2 };

export function createPresetRegions(): Region[] {
  return [
    {
      id: 'region-low-valley',
      name: 'Low Valley',
      color: '#1e3a5f',
      altitude: 30,
      isNoFlyZone: false,
    },
    {
      id: 'region-hill-zone',
      name: 'Hill Zone',
      color: '#3b4f2f',
      altitude: 80,
      isNoFlyZone: false,
    },
    {
      id: 'region-high-ridge',
      name: 'High Ridge',
      color: '#6b4423',
      altitude: 130,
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
}

function paintRect(
  grid: GridCell[][],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  region: Region
): void {
  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      if (y >= 0 && y < GRID_HEIGHT && x >= 0 && x < GRID_WIDTH) {
        grid[y][x] = {
          x,
          y,
          regionId: region.id,
          altitude: region.isNoFlyZone ? 0 : region.altitude,
          isNoFlyZone: region.isNoFlyZone,
        };
      }
    }
  }
}

export function createEmptyGrid(): GridCell[][] {
  const grid: GridCell[][] = [];
  for (let y = 0; y < GRID_HEIGHT; y++) {
    const row: GridCell[] = [];
    for (let x = 0; x < GRID_WIDTH; x++) {
      row.push({
        x,
        y,
        regionId: null,
        altitude: 0,
        isNoFlyZone: false,
      });
    }
    grid.push(row);
  }
  return grid;
}

export function createPresetGrid(regions: Region[]): GridCell[][] {
  const grid = createEmptyGrid();
  const byId = new Map(regions.map((r) => [r.id, r]));

  const lowValley = byId.get('region-low-valley');
  const hillZone = byId.get('region-hill-zone');
  const highRidge = byId.get('region-high-ridge');
  const nfz = byId.get(NFZ_REGION_ID);

  if (lowValley) paintRect(grid, 8, 22, 4, 20, lowValley);
  if (hillZone) paintRect(grid, 23, 38, 6, 26, hillZone);
  if (highRidge) paintRect(grid, 30, 46, 27, 44, highRidge);

  // Paint NFZs last so isNoFlyZone overrides altitude
  if (nfz) {
    paintRect(grid, 16, 20, 12, 18, nfz);
    paintRect(grid, 28, 33, 20, 24, nfz);
  }

  return grid;
}

export function createPresetDrones(): Drone[] {
  return [
    {
      id: 'drone-scout-x1',
      name: 'Scout-X1',
      payload: 2,
      maxBattery: 160,
      battery: 160,
      peakAltitude: 60,
      consumptionRate: 1.0,
      speed: 2,
      maxRange: 140,
      sensors: ['RGB', 'Thermal'],
      color: '#38bdf8',
    },
    {
      id: 'drone-hauler-m2',
      name: 'Hauler-M2',
      payload: 5,
      maxBattery: 260,
      battery: 260,
      peakAltitude: 100,
      consumptionRate: 1.2,
      speed: 1,
      maxRange: 180,
      sensors: ['RGB'],
      color: '#34d399',
    },
    {
      id: 'drone-heavy-h3',
      name: 'Heavy-H3',
      payload: 10,
      maxBattery: 420,
      battery: 420,
      peakAltitude: 160,
      consumptionRate: 1.6,
      speed: 1,
      maxRange: 240,
      sensors: ['RGB', 'Thermal', 'LiDAR'],
      color: '#a78bfa',
    },
  ];
}

export function createPresetTasks(): Task[] {
  return [
    {
      id: 'task-1',
      tid: 'T1',
      priority: 5,
      destX: 12,
      destY: 8,
      weight: 1,
      requiredSensor: 'Thermal',
      serviceTime: 2,
      manualDroneId: null,
    },
    {
      id: 'task-2',
      tid: 'T2',
      priority: 2,
      destX: 14,
      destY: 24,
      weight: 1,
      requiredSensor: 'RGB',
      serviceTime: 2,
      manualDroneId: null,
    },
    {
      id: 'task-3',
      tid: 'T3',
      priority: 4,
      destX: 26,
      destY: 12,
      weight: 4,
      requiredSensor: 'RGB',
      serviceTime: 2,
      manualDroneId: null,
    },
    {
      id: 'task-4',
      tid: 'T4',
      priority: 3,
      destX: 35,
      destY: 14,
      weight: 3,
      requiredSensor: 'None',
      serviceTime: 2,
      manualDroneId: null,
    },
    {
      id: 'task-5',
      tid: 'T5',
      priority: 5,
      destX: 38,
      destY: 34,
      weight: 6,
      requiredSensor: 'LiDAR',
      serviceTime: 3,
      manualDroneId: null,
    },
    {
      id: 'task-6',
      tid: 'T6',
      priority: 3,
      destX: 20,
      destY: 6,
      weight: 2,
      requiredSensor: 'None',
      serviceTime: 2,
      manualDroneId: null,
    },
    {
      id: 'task-7',
      tid: 'T7',
      priority: 4,
      destX: 41,
      destY: 40,
      weight: 5,
      requiredSensor: 'Thermal',
      serviceTime: 2,
      manualDroneId: null,
    },
  ];
}
