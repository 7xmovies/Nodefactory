/**
 * hud.ts — DOM HUD controller. React (Home.tsx) only renders the static
 * skeleton; this class wires the build bar, economy readouts, selection
 * panel, toasts, floating cash text and the full-screen overlays.
 */

import { BUILD_ORDER, GOAL_CASH, MACHINE_DEFS } from "./config";
import type { Machine, MachineType } from "./types";

export type ScreenName = "title" | "pause" | "victory" | null;

export interface HudCallbacks {
  onStart: () => void;
  onContinue: () => void;
  onResume: () => void;
  onRestart: () => void;
  onKeepPlaying: () => void;
  onSelectTool: (type: MachineType | null) => void;
  onUpgrade: () => void;
  onSellMachine: () => void;
  onMute: () => void;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing HUD element #${id}`);
  return node as T;
}

function fmt(n: number): string {
  return "$" + Math.round(n).toLocaleString("en-US");
}

export class Hud {
  private cb: HudCallbacks;
  private toolButtons = new Map<MachineType, HTMLButtonElement>();
  private activeTool: MachineType | null = null;

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.buildBuildBar();
    el("btn-start").addEventListener("click", () => cb.onStart());
    el("btn-continue").addEventListener("click", () => cb.onContinue());
    el("btn-resume").addEventListener("click", () => cb.onResume());
    el("btn-restart-pause").addEventListener("click", () => cb.onRestart());
    el("btn-restart-victory").addEventListener("click", () => cb.onRestart());
    el("btn-keep").addEventListener("click", () => cb.onKeepPlaying());
    el("btn-mute").addEventListener("click", () => cb.onMute());
    el("btn-upgrade").addEventListener("click", () => cb.onUpgrade());
    el("btn-sell-machine").addEventListener("click", () => cb.onSellMachine());
    el("btn-cancel-tool").addEventListener("click", () => this.selectTool(null));
  }

  // ------------------------------------------------------------- build bar

  private buildBuildBar(): void {
    const bar = el("hud-buildbar");
    bar.innerHTML = "";
    this.toolButtons.clear();
    for (const type of BUILD_ORDER) {
      const def = MACHINE_DEFS[type];
      const btn = document.createElement("button");
      btn.className = "build-btn";
      btn.dataset.type = type;
      btn.innerHTML =
        `<span class="build-key">${def.hotkey}</span>` +
        `<span class="build-name">${def.name}</span>` +
        `<span class="build-cost">${fmt(def.cost)}</span>`;
      btn.title = def.desc;
      btn.addEventListener("click", () => {
        this.selectTool(this.activeTool === type ? null : type);
      });
      bar.appendChild(btn);
      this.toolButtons.set(type, btn);
    }
    const cancel = document.createElement("button");
    cancel.className = "build-btn build-cancel";
    cancel.innerHTML = `<span class="build-name">Cancel</span>`;
    cancel.addEventListener("click", () => this.selectTool(null));
    bar.appendChild(cancel);
    el("btn-cancel-tool").classList.add("hidden");
  }

  selectTool(type: MachineType | null): void {
    this.activeTool = type;
    for (const [t, btn] of this.toolButtons) {
      btn.classList.toggle("active", t === type);
    }
    el("btn-cancel-tool").classList.toggle("hidden", type === null);
    this.cb.onSelectTool(type);
  }

  get selectedTool(): MachineType | null {
    return this.activeTool;
  }

  // ------------------------------------------------------------- readouts

  refresh(cash: number, ratePerMin: number, objectiveText: string | null, objectiveReward: number): void {
    const cashEl = el("hud-cash");
    cashEl.textContent = fmt(cash);
    cashEl.classList.toggle("rich", cash >= GOAL_CASH);
    el("hud-rate").textContent = `+${fmt(ratePerMin)}/min`;
    const fill = Math.max(0, Math.min(1, cash / GOAL_CASH));
    el("hud-goal-fill").style.width = `${(fill * 100).toFixed(1)}%`;
    el("hud-goal-label").textContent = `Goal: ${fmt(GOAL_CASH)}`;

    const obj = el("hud-objective");
    if (objectiveText) {
      obj.classList.remove("hidden");
      el("hud-objective-text").textContent = objectiveText;
      el("hud-objective-reward").textContent = objectiveReward > 0 ? `Reward: ${fmt(objectiveReward)}` : "";
    } else {
      obj.classList.add("hidden");
    }

    // affordability
    for (const [t, btn] of this.toolButtons) {
      btn.classList.toggle("cant-afford", cash < MACHINE_DEFS[t].cost);
    }
  }

  setHint(text: string): void {
    el("hud-hint").textContent = text;
  }

  // ---------------------------------------------------------------- panel

  showPanel(m: Machine, upgradePrice: number | null, refund: number): void {
    const def = MACHINE_DEFS[m.type];
    el("hud-panel").classList.remove("hidden");
    el("panel-name").textContent = def.name;
    el("panel-desc").textContent = def.desc;
    el("panel-level").textContent = "Level " + "▮".repeat(m.level) + "▯".repeat(3 - m.level);
    const up = el<HTMLButtonElement>("btn-upgrade");
    if (upgradePrice === null) {
      up.textContent = "Max level";
      up.disabled = true;
    } else {
      up.textContent = `Upgrade — ${fmt(upgradePrice)}`;
      up.disabled = false;
    }
    el("btn-sell-machine").textContent = `Demolish — +${fmt(refund)}`;
  }

  hidePanel(): void {
    el("hud-panel").classList.add("hidden");
  }

  get panelVisible(): boolean {
    return !el("hud-panel").classList.contains("hidden");
  }

  // --------------------------------------------------------------- toasts

  toast(text: string, kind: "info" | "success" | "error" = "info"): void {
    const box = el("hud-toasts");
    const t = document.createElement("div");
    t.className = `toast toast-${kind}`;
    t.textContent = text;
    box.appendChild(t);
    while (box.children.length > 4) box.removeChild(box.firstChild!);
    t.addEventListener("animationend", () => t.remove());
  }

  /** Floating "+$30" text at screen px. */
  floatText(text: string, x: number, y: number, kind: "cash" | "objective" = "cash"): void {
    const box = el("hud-floaters");
    const f = document.createElement("div");
    f.className = `floater floater-${kind}`;
    f.textContent = text;
    f.style.left = `${x}px`;
    f.style.top = `${y}px`;
    box.appendChild(f);
    f.addEventListener("animationend", () => f.remove());
  }

  cashPulse(): void {
    const c = el("hud-cash");
    c.classList.remove("pulse");
    void c.offsetWidth; // restart animation
    c.classList.add("pulse");
  }

  // -------------------------------------------------------------- screens

  showScreen(name: ScreenName): void {
    for (const s of ["screen-title", "screen-pause", "screen-victory"]) {
      el(s).classList.add("hidden");
    }
    if (name) el(`screen-${name}`).classList.remove("hidden");
  }

  setHasSave(has: boolean): void {
    el("btn-continue").classList.toggle("hidden", !has);
  }

  setVictoryStats(playtimeSec: number, totalEarned: number, machineCount: number): void {
    const mins = Math.floor(playtimeSec / 60);
    const secs = Math.floor(playtimeSec % 60);
    el("victory-time").textContent = `${mins}:${String(secs).padStart(2, "0")}`;
    el("victory-earned").textContent = fmt(totalEarned);
    el("victory-machines").textContent = String(machineCount);
  }

  setMuted(muted: boolean): void {
    el("btn-mute").textContent = muted ? "Sound: OFF" : "Sound: ON";
  }
}
