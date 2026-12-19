/**
 * config.ts — global tuning for Nodefactory.
 */

import type { MachineDef, MachineType } from "./types";

export const GRID_W = 18;
export const GRID_H = 14;

export const START_CASH = 250;
export const GOAL_CASH = 10000;

/** Conveyor speed in tiles/second. */
export const BELT_SPEED = 1.6;

/** Fraction of invested money refunded on sell. */
export const REFUND_RATE = 0.5;

/** Crafting speed multiplier per level. */
export const UPGRADE_MULT = [1, 1.7, 2.6] as const;

/** Seller price bonus per level. */
export const SELLER_BONUS = [1, 1.25, 1.5] as const;

/** Cost to go level -> level+1. */
export function upgradeCost(baseCost: number, level: number): number {
  return Math.round(baseCost * (level === 1 ? 0.75 : 1.25));
}

export const SALE_VALUE: Record<string, number> = {
  ore: 8,
  ingot: 30,
  part: 90,
};

export const MACHINE_DEFS: Record<MachineType, MachineDef> = {
  extractor: {
    type: "extractor",
    name: "Extractor",
    cost: 40,
    hotkey: "1",
    desc: "Drills raw Ore from the ground. Output faces the arrow.",
    period: 1.2,
  },
  belt: {
    type: "belt",
    name: "Conveyor",
    cost: 5,
    hotkey: "2",
    desc: "Moves items along the arrow direction.",
  },
  smelter: {
    type: "smelter",
    name: "Smelter",
    cost: 150,
    hotkey: "3",
    desc: "Smelts 2 Ore into 1 Ingot.",
    recipe: { input: "ore", inputPer: 2, inputCap: 4, output: "ingot", outCap: 2, time: 2.2 },
  },
  assembler: {
    type: "assembler",
    name: "Assembler",
    cost: 400,
    hotkey: "4",
    desc: "Assembles 2 Ingots into 1 Part.",
    recipe: { input: "ingot", inputPer: 2, inputCap: 4, output: "part", outCap: 2, time: 3.0 },
  },
  seller: {
    type: "seller",
    name: "Exporter",
    cost: 100,
    hotkey: "5",
    desc: "Sells anything delivered to it. Upgrade for better prices.",
  },
};

export const BUILD_ORDER: MachineType[] = ["extractor", "belt", "smelter", "assembler", "seller"];

export interface Objective {
  id: string;
  text: string;
  reward: number;
  done: (s: {
    cash: number;
    placedCounts: Record<MachineType, number>;
    soldCounts: Record<string, number>;
  }) => boolean;
}

export const OBJECTIVES: Objective[] = [
  {
    id: "extractor",
    text: "Place an Extractor",
    reward: 25,
    done: (s) => s.placedCounts.extractor >= 1,
  },
  {
    id: "smelter",
    text: "Build a Smelter",
    reward: 50,
    done: (s) => s.placedCounts.smelter >= 1,
  },
  {
    id: "belts",
    text: "Lay 3 Conveyors",
    reward: 25,
    done: (s) => s.placedCounts.belt >= 3,
  },
  {
    id: "ingot",
    text: "Sell your first Ingot",
    reward: 50,
    done: (s) => (s.soldCounts.ingot ?? 0) >= 1,
  },
  {
    id: "assembler",
    text: "Build an Assembler",
    reward: 100,
    done: (s) => s.placedCounts.assembler >= 1,
  },
  {
    id: "rich",
    text: `Reach $${GOAL_CASH.toLocaleString("en-US")}`,
    reward: 0,
    done: (s) => s.cash >= GOAL_CASH,
  },
];

export const COLORS = {
  background: 0x0b0e12,
  ground: 0x141a22,
  gridLine: 0x2a3646,
  accentAmber: 0xffb648,
  accentCyan: 0x59d6ff,
  accentGreen: 0x6fe38b,
  danger: 0xff5d5d,
} as const;

export const SAVE_KEY = "nodefactory.save.v1";
