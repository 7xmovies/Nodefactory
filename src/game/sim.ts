/**
 * sim.ts — pure factory simulation. No rendering here.
 *
 * Push-based logistics: every producer pushes its item onto the tile its
 * arrow points at. Belts carry one item at a time (progress 0..1 per tile),
 * machines buffer inputs, the Exporter sells anything that reaches it.
 */

import {
  BELT_SPEED,
  GRID_H,
  GRID_W,
  MACHINE_DEFS,
  REFUND_RATE,
  SALE_VALUE,
  SELLER_BONUS,
  START_CASH,
  UPGRADE_MULT,
  upgradeCost,
} from "./config";
import type { ItemKind, Machine, MachineSave, MachineType, SaveData } from "./types";

/** Tile step per rotation: 0=+X, 1=+Z, 2=-X, 3=-Z. */
export const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

export interface SimEvent {
  kind: "sell" | "place" | "remove" | "upgrade" | "error";
  x: number;
  y: number;
  amount?: number;
  item?: ItemKind;
  text?: string;
}

export function speedMul(m: Machine): number {
  return UPGRADE_MULT[m.level - 1];
}

export function saleValue(kind: ItemKind, seller: Machine): number {
  return Math.round(SALE_VALUE[kind] * SELLER_BONUS[seller.level - 1]);
}

export class Sim {
  cash = START_CASH;
  totalEarned = 0;
  soldCounts: Record<ItemKind, number> = { ore: 0, ingot: 0, part: 0 };
  placedCounts: Record<MachineType, number> = {
    extractor: 0,
    belt: 0,
    smelter: 0,
    assembler: 0,
    seller: 0,
  };
  readonly machines: Machine[] = [];
  readonly grid: (Machine | null)[];
  readonly events: SimEvent[] = [];
  private nextId = 1;

  constructor() {
    this.grid = new Array<Machine | null>(GRID_W * GRID_H).fill(null);
  }

  private idx(x: number, y: number): number {
    return y * GRID_W + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H;
  }

  at(x: number, y: number): Machine | null {
    return this.inBounds(x, y) ? this.grid[this.idx(x, y)] : null;
  }

  canPlace(type: MachineType, x: number, y: number): boolean {
    return this.inBounds(x, y) && this.grid[this.idx(x, y)] === null && MACHINE_DEFS[type] !== undefined;
  }

  afford(type: MachineType): boolean {
    return this.cash >= MACHINE_DEFS[type].cost;
  }

  place(type: MachineType, x: number, y: number, rot: number): boolean {
    const def = MACHINE_DEFS[type];
    if (!this.canPlace(type, x, y)) {
      this.events.push({ kind: "error", x, y, text: "Tile blocked" });
      return false;
    }
    if (this.cash < def.cost) {
      this.events.push({ kind: "error", x, y, text: "Not enough cash" });
      return false;
    }
    this.cash -= def.cost;
    const m: Machine = {
      id: this.nextId++,
      type,
      x,
      y,
      rot: ((rot % 4) + 4) % 4,
      level: 1,
      progress: 0,
      inBuf: 0,
      outBuf: 0,
      sellCd: 0,
      beltItem: null,
      invest: def.cost,
    };
    this.grid[this.idx(x, y)] = m;
    this.machines.push(m);
    this.placedCounts[type]++;
    this.events.push({ kind: "place", x, y });
    return true;
  }

  upgradePrice(m: Machine): number | null {
    return m.level >= 3 ? null : upgradeCost(MACHINE_DEFS[m.type].cost, m.level);
  }

  upgrade(m: Machine): boolean {
    const price = this.upgradePrice(m);
    if (price === null || this.cash < price) {
      this.events.push({ kind: "error", x: m.x, y: m.y, text: "Cannot upgrade" });
      return false;
    }
    this.cash -= price;
    m.invest += price;
    m.level++;
    this.events.push({ kind: "upgrade", x: m.x, y: m.y });
    return true;
  }

  refundValue(m: Machine): number {
    return Math.round(m.invest * REFUND_RATE);
  }

  remove(m: Machine): void {
    const i = this.machines.indexOf(m);
    if (i < 0) return;
    this.machines.splice(i, 1);
    this.grid[this.idx(m.x, m.y)] = null;
    this.cash += this.refundValue(m);
    this.events.push({ kind: "remove", x: m.x, y: m.y });
  }

  /** Try to deliver `kind` onto tile (x,y). Returns true if accepted. */
  private deliver(x: number, y: number, kind: ItemKind): boolean {
    const t = this.at(x, y);
    if (!t) return false;
    switch (t.type) {
      case "belt":
        if (t.beltItem === null) {
          t.beltItem = { kind, progress: 0 };
          return true;
        }
        return false;
      case "smelter": {
        const r = MACHINE_DEFS.smelter.recipe!;
        if (kind === r.input && t.inBuf < r.inputCap) {
          t.inBuf++;
          return true;
        }
        return false;
      }
      case "assembler": {
        const r = MACHINE_DEFS.assembler.recipe!;
        if (kind === r.input && t.inBuf < r.inputCap) {
          t.inBuf++;
          return true;
        }
        return false;
      }
      case "seller":
        if (t.sellCd <= 0) {
          this.sell(kind, t);
          t.sellCd = 0.15;
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  private sell(kind: ItemKind, seller: Machine): void {
    const value = saleValue(kind, seller);
    this.cash += value;
    this.totalEarned += value;
    this.soldCounts[kind]++;
    this.events.push({ kind: "sell", x: seller.x, y: seller.y, amount: value, item: kind });
  }

  tick(dt: number): void {
    const machines = this.machines;
    for (let i = 0; i < machines.length; i++) {
      const m = machines[i];

      if (m.type === "seller") {
        if (m.sellCd > 0) m.sellCd -= dt;
        continue;
      }

      if (m.type === "belt") {
        const item = m.beltItem;
        if (item !== null) {
          item.progress += BELT_SPEED * dt;
          if (item.progress >= 1) {
            const [dx, dz] = DIRS[m.rot];
            if (this.deliver(m.x + dx, m.y + dz, item.kind)) {
              m.beltItem = null;
            } else {
              item.progress = 1; // stalled: jammed output
            }
          }
        }
        continue;
      }

      if (m.type === "extractor") {
        const def = MACHINE_DEFS.extractor;
        m.progress += (dt * speedMul(m)) / def.period!;
        if (m.progress >= 1) {
          const [dx, dz] = DIRS[m.rot];
          if (this.deliver(m.x + dx, m.y + dz, "ore")) {
            m.progress -= 1;
          } else {
            m.progress = 1; // output full: wait
          }
        }
        continue;
      }

      // smelter / assembler
      const r = MACHINE_DEFS[m.type].recipe!;
      if (m.outBuf < r.outCap && m.inBuf >= r.inputPer) {
        m.progress += (dt * speedMul(m)) / r.time;
        if (m.progress >= 1) {
          m.progress -= 1;
          m.inBuf -= r.inputPer;
          m.outBuf++;
        }
      } else if (m.progress > 0 && m.inBuf < r.inputPer) {
        m.progress = 0; // starved: reset craft
      }
      if (m.outBuf > 0) {
        const [dx, dz] = DIRS[m.rot];
        if (this.deliver(m.x + dx, m.y + dz, r.output)) {
          m.outBuf--;
        }
      }
    }
  }

  // ------------------------------------------------------------------ save

  toSave(playtime: number): SaveData {
    return {
      v: 1,
      cash: Math.round(this.cash),
      totalEarned: Math.round(this.totalEarned),
      soldCounts: { ...this.soldCounts },
      placedCounts: { ...this.placedCounts },
      objectiveIndex: 0,
      playtime,
      machines: this.machines.map(
        (m): MachineSave => ({ t: m.type, x: m.x, y: m.y, r: m.rot, l: m.level, inv: m.invest }),
      ),
    };
  }

  load(data: SaveData): void {
    this.cash = data.cash;
    this.totalEarned = data.totalEarned;
    this.soldCounts = { ore: 0, ingot: 0, part: 0 };
    Object.assign(this.soldCounts, data.soldCounts ?? {});
    this.placedCounts = { extractor: 0, belt: 0, smelter: 0, assembler: 0, seller: 0 };
    Object.assign(this.placedCounts, data.placedCounts ?? {});
    for (const s of data.machines) {
      if (!this.canPlace(s.t, s.x, s.y)) continue;
      const m: Machine = {
        id: this.nextId++,
        type: s.t,
        x: s.x,
        y: s.y,
        rot: s.r,
        level: Math.min(3, Math.max(1, s.l)),
        progress: 0,
        inBuf: 0,
        outBuf: 0,
        sellCd: 0,
        beltItem: null,
        invest: s.inv,
      };
      this.grid[this.idx(s.x, s.y)] = m;
      this.machines.push(m);
    }
  }
}
