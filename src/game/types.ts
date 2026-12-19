/**
 * types.ts — shared types.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Camera pose (right-handed): yaw around the Y axis (turning right increases in the negative direction), pitch around the X axis (looking up is positive). */
export interface CameraRig {
  yaw: number;
  pitch: number;
  pos: Vec3;
}

/** Common interface for pooled objects: avoids allocation in the hot loop. */
export interface Poolable {
  alive: boolean;
  reset(): void;
}

export class Pool<T extends Poolable> {
  private items: T[] = [];
  constructor(private factory: () => T, size: number) {
    for (let i = 0; i < size; i++) this.items.push(factory());
  }
  obtain(): T | null {
    for (const it of this.items) {
      if (!it.alive) {
        it.alive = true;
        it.reset();
        return it;
      }
    }
    return null; // pool exhausted: rather spawn nothing than allocate in the hot loop
  }
  each(fn: (it: T) => void): void {
    for (const it of this.items) if (it.alive) fn(it);
  }
}

// ---------------------------------------------------------------------------
// Nodefactory game types
// ---------------------------------------------------------------------------

export type ItemKind = "ore" | "ingot" | "part";

export type MachineType = "extractor" | "belt" | "smelter" | "assembler" | "seller";

export const ITEM_KINDS: ItemKind[] = ["ore", "ingot", "part"];

export interface Recipe {
  input: ItemKind;
  inputPer: number;
  inputCap: number;
  output: ItemKind;
  outCap: number;
  /** seconds per craft at level 1 */
  time: number;
}

export interface MachineDef {
  type: MachineType;
  name: string;
  cost: number;
  hotkey: string;
  desc: string;
  /** extractor production period (s) */
  period?: number;
  recipe?: Recipe;
}

export interface BeltItem {
  kind: ItemKind;
  /** 0 (just entered) .. 1 (ready to leave) */
  progress: number;
}

export interface Machine {
  id: number;
  type: MachineType;
  x: number;
  y: number;
  /** 0 = +X, 1 = +Z, 2 = -X, 3 = -Z */
  rot: number;
  /** 1..3 */
  level: number;
  /** crafting progress 0..1 */
  progress: number;
  /** stored input items */
  inBuf: number;
  /** stored output items */
  outBuf: number;
  /** seller cooldown (s) */
  sellCd: number;
  /** item currently riding this belt tile (belts only) */
  beltItem: BeltItem | null;
  /** total money invested (for refund) */
  invest: number;
}

export interface MachineSave {
  t: MachineType;
  x: number;
  y: number;
  r: number;
  l: number;
  inv: number;
}

export interface SaveData {
  v: 1;
  cash: number;
  totalEarned: number;
  soldCounts: Record<ItemKind, number>;
  placedCounts: Record<MachineType, number>;
  objectiveIndex: number;
  playtime: number;
  machines: MachineSave[];
}
