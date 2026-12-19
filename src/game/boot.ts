/**
 * boot.ts — Nodefactory orchestrator.
 *
 * Owns the game session: input, camera, fixed-timestep loop, state machine
 * (title → playing ⇄ paused → victory), objectives, saves and all wiring
 * between sim (logic), world (rendering) and hud (DOM).
 *
 * Contract with the React shell (src/pages/Home.tsx):
 *   startGame(canvas)  mounts a session onto an existing <canvas>
 *   stopGame()         tears everything down
 * Calling startGame twice is safe: the previous session is stopped first.
 */

import { GOAL_CASH, OBJECTIVES, SAVE_KEY } from "./config";
import { AudioSystem } from "./audio";
import { GameLoop } from "./engine";
import { GameStateMachine } from "./state";
import { Hud } from "./hud";
import { Sim, type SimEvent } from "./sim";
import { storage } from "./storage";
import type { Machine, MachineType, SaveData } from "./types";
import { World } from "./world";

const GRID_W = 18;
const GRID_H = 14;

declare global {
  interface Window {
    /** Camera-target probe — scripts/verify-game.mjs asserts direction mapping through it. */
    __gameProbe?: () => { x: number; y: number; z: number };
    /** Readiness signal — the self-check waits for it before screenshotting/asserting. */
    __GAME_READY__?: boolean;
  }
}

const AUTOSAVE_INTERVAL = 8;

class Game {
  readonly world: World;
  readonly fsm = new GameStateMachine();
  /** Public for the debug hook; reassigned on new game / load. */
  sim: Sim = new Sim();
  private hud: Hud;
  private audio = new AudioSystem();
  private loop: GameLoop;

  private elapsed = 0;
  private playtime = 0;
  private autosaveT = 0;
  private hudT = 0;
  private objectiveIndex = 0;
  private victoryShown = false;

  private tool: MachineType | null = null;
  private ghostRot = 0;
  private hoverTile: { x: number; y: number } | null = null;
  private selected: Machine | null = null;

  private sells: { t: number; amount: number }[] = [];

  // input state
  private held = new Set<string>();
  private dragButton = -1;
  private dragMoved = 0;
  private lastPointer = { x: 0, y: 0 };

  private fpsEma = 60;
  private degradeT = 0;
  private lowQuality = false;

  private unsubscribe: Array<() => void> = [];
  private disposed = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.world = new World(canvas);
    this.hud = new Hud({
      onStart: () => this.startNewGame(),
      onContinue: () => this.continueGame(),
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onKeepPlaying: () => this.keepPlaying(),
      onSelectTool: (t) => this.setTool(t),
      onUpgrade: () => this.upgradeSelected(),
      onSellMachine: () => this.sellSelected(),
      onMute: () => this.hud.setMuted(this.audio.toggleMute()),
    });
    this.hud.setMuted(this.audio.muted);

    // If a save exists, load it now so the title screen shows the real factory.
    const save = this.readSave();
    if (save) {
      this.applySave(save);
      this.hud.setHasSave(true);
    }

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: () => this.render(),
    });
    this.bindInput();
    this.world.setSize(window.innerWidth, window.innerHeight);
    this.fsm.onChange((s) => this.onStateChange(s));
    this.onStateChange(this.fsm.state);
    this.loop.start();
  }

  // ---------------------------------------------------------------- state

  private onStateChange(s: string): void {
    const playing = s === "playing";
    document.getElementById("hud-econ")?.classList.toggle("hidden", s === "title");
    document.getElementById("hud-buildbar-wrap")?.classList.toggle("hidden", s === "title");
    this.hud.showScreen(
      s === "playing" ? null : s === "gameover" ? "victory" : s === "paused" ? "pause" : "title",
    );
    if (s === "gameover") {
      this.hud.setVictoryStats(this.playtime, this.sim.totalEarned, this.sim.machines.length);
    }
    if (playing) this.audio.startMusic();
    if (s === "paused") this.save();
    this.updateHint();
  }

  private startNewGame(): void {
    this.sim = new Sim();
    this.playtime = 0;
    this.objectiveIndex = 0;
    this.victoryShown = false;
    this.sells = [];
    this.selected = null;
    this.world.setSelected(null);
    this.hud.hidePanel();
    this.clearSave();
    this.audio.sfx("ui");
    this.enterPlay();
  }

  private continueGame(): void {
    this.audio.sfx("ui");
    this.enterPlay();
  }

  private enterPlay(): void {
    if (this.fsm.state === "title") this.fsm.transition("playing");
    else if (this.fsm.state === "paused") this.fsm.transition("playing");
    else if (this.fsm.state === "gameover") this.fsm.transition("playing");
  }

  private resume(): void {
    this.audio.sfx("ui");
    if (this.fsm.state === "paused") this.fsm.transition("playing");
  }

  private restart(): void {
    const from = this.fsm.state;
    this.sim = new Sim();
    this.playtime = 0;
    this.objectiveIndex = 0;
    this.victoryShown = false;
    this.sells = [];
    this.selected = null;
    this.world.setSelected(null);
    this.hud.hidePanel();
    this.clearSave();
    if (from === "gameover" || from === "paused" || from === "title") {
      this.fsm.transition("playing");
    }
  }

  private keepPlaying(): void {
    this.victoryShown = true;
    this.audio.sfx("ui");
    if (this.fsm.state === "gameover") this.fsm.transition("playing");
  }

  private pauseToggle(): void {
    if (this.fsm.state === "playing") {
      this.fsm.transition("paused");
    } else if (this.fsm.state === "paused") {
      this.fsm.transition("playing");
    }
  }

  // ---------------------------------------------------------------- input

  private bindInput(): void {
    const on = <T extends Event>(
      el: Window | Document | HTMLElement,
      type: string,
      fn: (e: T) => void,
      opts?: AddEventListenerOptions,
    ) => {
      const h = fn as EventListener;
      el.addEventListener(type, h, opts);
      this.unsubscribe.push(() => el.removeEventListener(type, h, opts));
    };

    on<KeyboardEvent>(window, "keydown", (e) => {
      if (e.repeat) return;
      this.held.add(e.code);
      this.onKey(e.code);
    });
    on<KeyboardEvent>(window, "keyup", (e) => this.held.delete(e.code));
    on(window, "blur", () => {
      this.held.clear();
      if (this.fsm.state === "playing") this.fsm.transition("paused");
    });
    on(document, "visibilitychange", () => {
      if (document.hidden) {
        this.held.clear();
        this.save();
        if (this.fsm.state === "playing") this.fsm.transition("paused");
      }
    });
    on(window, "beforeunload", () => this.save());
    on(window, "resize", () => this.world.setSize(window.innerWidth, window.innerHeight));

    on<WheelEvent>(this.canvas, "wheel", (e) => {
      e.preventDefault();
      this.world.rig.zoom(e.deltaY * 0.012);
    }, { passive: false });
    on<MouseEvent>(this.canvas, "contextmenu", (e) => e.preventDefault());

    on<PointerEvent>(this.canvas, "pointerdown", (e) => {
      this.dragButton = e.button;
      this.dragMoved = 0;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    });
    on<PointerEvent>(this.canvas, "pointermove", (e) => {
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.dragMoved += Math.abs(dx) + Math.abs(dy);
      if (this.dragButton === 2 && this.fsm.state === "playing") {
        this.world.rig.rotate(dx * 0.006);
      }
      this.hoverTile = this.world.pickTile(e.clientX, e.clientY);
    });
    on<PointerEvent>(this.canvas, "pointerup", (e) => {
      const wasDrag = this.dragMoved > 6;
      const button = this.dragButton;
      this.dragButton = -1;
      if (!wasDrag && button === 0) this.onClick(e.clientX, e.clientY);
      if (button === 2 && !wasDrag) this.onRightClick();
    });
  }

  private onKey(code: string): void {
    if (this.fsm.state === "title" && (code === "Space" || code === "Enter")) {
      const hasSave = this.readSave() !== null;
      if (hasSave) this.continueGame();
      else this.startNewGame();
      return;
    }
    if (code === "Escape") {
      if (this.fsm.state === "playing") {
        if (this.tool) this.setTool(null);
        else if (this.selected) this.deselect();
        else this.fsm.transition("paused");
      } else if (this.fsm.state === "paused") {
        this.fsm.transition("playing");
      }
      return;
    }
    if (this.fsm.state !== "playing") return;

    const toolKeys: Record<string, MachineType> = {
      Digit1: "extractor",
      Digit2: "belt",
      Digit3: "smelter",
      Digit4: "assembler",
      Digit5: "seller",
    };
    if (toolKeys[code]) {
      this.setTool(this.tool === toolKeys[code] ? null : toolKeys[code]);
      return;
    }
    if (code === "KeyR") {
      if (this.tool) {
        this.ghostRot = (this.ghostRot + 1) % 4;
        this.audio.sfx("ui");
      } else if (this.selected) {
        this.selected.rot = (this.selected.rot + 1) % 4;
        this.audio.sfx("place");
      }
      return;
    }
    if (code === "KeyQ") this.world.rig.rotate(0.35);
    if (code === "KeyE") this.world.rig.rotate(-0.35);
  }

  private onClick(px: number, py: number): void {
    if (this.fsm.state !== "playing") return;
    const tile = this.world.pickTile(px, py);
    if (!tile) return;
    if (this.tool) {
      this.sim.place(this.tool, tile.x, tile.y, this.ghostRot);
      return;
    }
    const m = this.sim.at(tile.x, tile.y);
    if (m) this.select(m);
    else this.deselect();
  }

  private onRightClick(): void {
    if (this.fsm.state !== "playing") return;
    if (this.tool) this.setTool(null);
    else this.deselect();
  }

  private select(m: Machine): void {
    this.selected = m;
    this.world.setSelected(m);
    this.hud.showPanel(m, this.sim.upgradePrice(m), this.sim.refundValue(m));
    this.audio.sfx("ui");
    this.updateHint();
  }

  private deselect(): void {
    this.selected = null;
    this.world.setSelected(null);
    this.hud.hidePanel();
    this.updateHint();
  }

  private setTool(t: MachineType | null): void {
    this.tool = t;
    if (t) {
      this.deselect();
      this.audio.sfx("ui");
    }
    this.updateHint();
  }

  private updateHint(): void {
    if (this.fsm.state !== "playing") {
      this.hud.setHint("");
      return;
    }
    if (this.tool) {
      this.hud.setHint("Click a tile to place · R rotates · Right-click / Esc cancels");
    } else if (this.selected) {
      this.hud.setHint("R rotates the machine · Demolish refunds 50% · Esc deselects");
    } else {
      this.hud.setHint("Pick a build tool below, or click a machine to manage it");
    }
  }

  private upgradeSelected(): void {
    if (!this.selected) return;
    this.sim.upgrade(this.selected);
    if (this.selected) {
      this.hud.showPanel(this.selected, this.sim.upgradePrice(this.selected), this.sim.refundValue(this.selected));
    }
  }

  private sellSelected(): void {
    if (!this.selected) return;
    const m = this.selected;
    this.sim.remove(m);
    this.deselect();
  }

  // ------------------------------------------------------------------ loop

  private update(dt: number): void {
    this.elapsed += dt;

    // fps watchdog -> quality degrade
    const inst = 1 / Math.max(dt, 1e-4);
    this.fpsEma += (inst - this.fpsEma) * 0.05;
    this.degradeT += dt;
    if (this.degradeT > 2) {
      this.degradeT = 0;
      if (!this.lowQuality && this.fpsEma < 45) {
        this.lowQuality = true;
        this.world.setQuality(true);
      }
    }

    if (this.fsm.state === "playing") {
      // camera pan (screen-relative; W = camera forward = -Z at yaw 0)
      let mx = 0;
      let mz = 0;
      if (this.held.has("KeyW") || this.held.has("ArrowUp")) mz += 1;
      if (this.held.has("KeyS") || this.held.has("ArrowDown")) mz -= 1;
      if (this.held.has("KeyD") || this.held.has("ArrowRight")) mx += 1;
      if (this.held.has("KeyA") || this.held.has("ArrowLeft")) mx -= 1;
      if (mx !== 0 || mz !== 0) this.world.rig.pan(mx, mz, dt);
      if (this.held.has("KeyQ")) this.world.rig.rotate(1.6 * dt);
      if (this.held.has("KeyE")) this.world.rig.rotate(-1.6 * dt);

      this.playtime += dt;
      this.sim.tick(dt);
      this.drainEvents();
      this.checkObjectives();

      this.autosaveT += dt;
      if (this.autosaveT >= AUTOSAVE_INTERVAL) {
        this.autosaveT = 0;
        this.save();
      }
    } else if (this.fsm.state === "title") {
      this.world.rig.rotate(0.12 * dt); // slow showcase orbit
    }

    // ghost follows hover
    if (this.fsm.state === "playing" && this.tool) {
      this.world.setHover(this.hoverTile);
      const ok =
        this.hoverTile !== null &&
        this.sim.canPlace(this.tool, this.hoverTile.x, this.hoverTile.y) &&
        this.sim.afford(this.tool);
      this.world.setGhost(this.tool, this.hoverTile, this.ghostRot, ok);
    } else {
      this.world.setHover(this.fsm.state === "playing" && !this.tool ? this.hoverTile : null);
      this.world.setGhost(null, null, 0, false);
    }

    this.world.sync(this.sim, dt, this.elapsed);

    // HUD refresh at 5 Hz
    this.hudT += dt;
    if (this.hudT >= 0.2) {
      this.hudT = 0;
      this.refreshHud();
    }
  }

  private render(): void {
    this.rigApply();
    this.world.render();
    if (!window.__GAME_READY__) window.__GAME_READY__ = true;
  }

  private rigApply(): void {
    this.world.rig.apply();
  }

  // -------------------------------------------------------------- sim glue

  private drainEvents(): void {
    const evts = this.sim.events;
    for (let i = 0; i < evts.length; i++) {
      const e: SimEvent = evts[i];
      switch (e.kind) {
        case "sell": {
          const amount = e.amount ?? 0;
          this.sells.push({ t: this.elapsed, amount });
          this.hud.cashPulse();
          this.audio.sfx("sell");
          const c = this.tileScreen(e.x, e.y, 0.8);
          this.hud.floatText(`+$${amount}`, c.x, c.y);
          const w = this.tileWorld(e.x, e.y);
          this.world.particles.burst(w.x, 0.5, w.z, 8, [0.45, 0.95, 0.5], 1.2, 2.0);
          break;
        }
        case "place": {
          this.audio.sfx("place");
          const w = this.tileWorld(e.x, e.y);
          this.world.particles.burst(w.x, 0.3, w.z, 6, [0.6, 0.5, 0.35], 1.4, 1.6);
          break;
        }
        case "remove":
          this.audio.sfx("remove");
          break;
        case "upgrade": {
          this.audio.sfx("upgrade");
          const w = this.tileWorld(e.x, e.y);
          this.world.particles.burst(w.x, 0.6, w.z, 14, [0.35, 0.85, 1.0], 1.4, 2.4);
          break;
        }
        case "error":
          this.audio.sfx("error");
          if (e.text) this.hud.toast(e.text, "error");
          break;
      }
    }
    evts.length = 0;
  }

  private tileScreen(x: number, y: number, h: number): { x: number; y: number } {
    const w = this.tileWorld(x, y);
    return this.world.toScreen(w.x, h, w.z);
  }

  tileWorld(x: number, y: number): { x: number; z: number } {
    return { x: x - GRID_W / 2 + 0.5, z: y - GRID_H / 2 + 0.5 };
  }

  private checkObjectives(): void {
    // Victory is checked unconditionally: reaching the goal wins even if an
    // earlier tutorial objective is somehow still open.
    if (!this.victoryShown && this.sim.cash >= GOAL_CASH) {
      while (this.objectiveIndex < OBJECTIVES.length) {
        const o = OBJECTIVES[this.objectiveIndex];
        if (o.reward > 0) this.sim.cash += o.reward;
        this.objectiveIndex++;
      }
      this.audio.sfx("win");
      this.save();
      this.fsm.transition("gameover"); // victory screen
      return;
    }
    while (this.objectiveIndex < OBJECTIVES.length) {
      const o = OBJECTIVES[this.objectiveIndex];
      if (!o.done(this.sim)) break;
      this.objectiveIndex++;
      if (o.reward > 0) {
        this.sim.cash += o.reward;
        this.hud.toast(`Objective complete: ${o.text}  (+$${o.reward})`, "success");
      } else {
        this.hud.toast(`Objective complete: ${o.text}`, "success");
      }
      this.audio.sfx("objective");
    }
  }

  private refreshHud(): void {
    const o = this.objectiveIndex < OBJECTIVES.length ? OBJECTIVES[this.objectiveIndex] : null;
    this.hud.refresh(this.sim.cash, this.ratePerMin(), o?.text ?? null, o?.reward ?? 0);
    if (this.selected) {
      // keep panel costs in sync (cash may have changed)
      this.hud.showPanel(this.selected, this.sim.upgradePrice(this.selected), this.sim.refundValue(this.selected));
    }
  }

  private ratePerMin(): number {
    const cutoff = this.elapsed - 15;
    let sum = 0;
    let n = 0;
    for (let i = this.sells.length - 1; i >= 0; i--) {
      if (this.sells[i].t < cutoff) {
        this.sells.splice(0, i + 1);
        break;
      }
      sum += this.sells[i].amount;
      n++;
    }
    void n;
    return (sum / 15) * 60;
  }

  // ------------------------------------------------------------------ save

  private readSave(): SaveData | null {
    const s = storage.get<SaveData | null>(SAVE_KEY, null);
    if (!s || s.v !== 1 || !Array.isArray(s.machines)) return null;
    return s;
  }

  private save(): void {
    if (this.fsm.state === "title") return;
    const data = this.sim.toSave(this.playtime);
    data.objectiveIndex = this.objectiveIndex;
    storage.set(SAVE_KEY, data);
    this.hud.setHasSave(true);
  }

  private applySave(s: SaveData): void {
    this.sim = new Sim();
    this.sim.load(s);
    this.playtime = s.playtime ?? 0;
    this.objectiveIndex = Math.min(s.objectiveIndex ?? 0, OBJECTIVES.length);
    this.victoryShown = this.objectiveIndex >= OBJECTIVES.length;
  }

  private clearSave(): void {
    storage.remove(SAVE_KEY);
    this.hud.setHasSave(false);
  }

  // --------------------------------------------------------------- dispose

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.save();
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.loop.stop();
    this.audio.dispose();
    this.world.dispose();
  }
}

let session: Game | null = null;

export function startGame(canvas: HTMLCanvasElement): void {
  stopGame();
  window.__GAME_READY__ = false;
  window.__gameProbe = undefined;
  session = new Game(canvas);
  window.__gameProbe = () => {
    const t = session?.world.rig.target;
    return t ? { x: t.x, y: t.y, z: t.z } : { x: 0, y: 0, z: 0 };
  };
  // Minimal debug/testing hook (also handy in the console).
  (window as unknown as Record<string, unknown>).__nf = {
    place: (t: MachineType, x: number, y: number, r: number) => session?.sim.place(t, x, y, r),
    cash: () => session?.sim.cash,
    grant: (n: number) => {
      if (session) session.sim.cash += n;
    },
    screenOf: (x: number, y: number, h = 0) => {
      if (!session) return null;
      const w = session.tileWorld(x, y);
      return session.world.toScreen(w.x, h, w.z);
    },
    machines: () => session?.sim.machines.length,
    state: () => session?.fsm.state,
  };
}

export function stopGame(): void {
  session?.dispose();
  session = null;
  window.__GAME_READY__ = false;
}
