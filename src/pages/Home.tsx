/**
 * Home.tsx — the page that hosts the game canvas.
 *
 * React only owns the static DOM shell (canvas + HUD skeleton); all behavior
 * lives under src/game/ and never re-renders React. Start the game in an
 * effect and tear it down in the cleanup so React StrictMode's
 * mount → unmount → mount cycle does not leak a second renderer or loop.
 */

import { useEffect, useRef } from 'react'
import { startGame, stopGame } from '@/game/boot'

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    startGame(canvas)
    return () => stopGame()
  }, [])

  return (
    <div id="game-root">
      <canvas id="game-canvas" ref={canvasRef} />
      <div id="ui-overlay">
        {/* economy (top left) */}
        <div id="hud-econ" className="panel hidden">
          <div id="hud-cash">$0</div>
          <div id="hud-rate">+$0/min</div>
          <div id="hud-goal">
            <div id="hud-goal-fill" />
          </div>
          <div id="hud-goal-label" />
        </div>

        {/* top right: mute + current objective */}
        <div id="hud-topright">
          <button id="btn-mute" className="hud-btn">Sound: ON</button>
          <div id="hud-objective" className="panel hidden">
            <div className="obj-label">Objective</div>
            <div id="hud-objective-text" />
            <div id="hud-objective-reward" />
          </div>
        </div>

        {/* transient layers */}
        <div id="hud-toasts" />
        <div id="hud-floaters" />
        <div id="hud-hint" />

        {/* selection panel */}
        <div id="hud-panel" className="panel hidden">
          <div id="panel-name" />
          <div id="panel-level" />
          <div id="panel-desc" />
          <button id="btn-upgrade" className="panel-btn">Upgrade</button>
          <button id="btn-sell-machine" className="panel-btn danger">Demolish</button>
        </div>

        {/* build bar */}
        <div id="hud-buildbar-wrap" className="hidden">
          <div id="hud-buildbar" className="panel" />
          <button id="btn-cancel-tool" className="hud-btn">Cancel tool (Esc)</button>
        </div>

        {/* title screen */}
        <div id="screen-title" className="screen">
          <div className="screen-inner">
            <h1 className="logo">NODEFACTORY</h1>
            <p className="tagline">Dig it. Smelt it. Ship it. Get rich.</p>
            <div className="screen-btns">
              <button id="btn-continue" className="big-btn hidden">Continue</button>
              <button id="btn-start" className="big-btn">New Game</button>
            </div>
            <div className="controls-help">
              <span><b>WASD / Arrows</b> pan camera</span>
              <span><b>Right-drag / Q·E</b> rotate</span>
              <span><b>Wheel</b> zoom</span>
              <span><b>1–5</b> build tool</span>
              <span><b>R</b> rotate blueprint</span>
              <span><b>Click</b> place / select</span>
              <span><b>Esc</b> pause / cancel</span>
            </div>
            <p className="fineprint">
              Chain Extractors → Smelters → Assemblers → Exporters. Reach $10,000 to win.
              Progress auto-saves in this browser.
            </p>
          </div>
        </div>

        {/* pause screen */}
        <div id="screen-pause" className="screen hidden">
          <div className="screen-inner">
            <h2>Paused</h2>
            <div className="screen-btns">
              <button id="btn-resume" className="big-btn">Resume</button>
              <button id="btn-restart-pause" className="big-btn ghost">Restart</button>
            </div>
            <p className="fineprint">Progress is saved automatically.</p>
          </div>
        </div>

        {/* victory screen */}
        <div id="screen-victory" className="screen hidden">
          <div className="screen-inner">
            <h2 className="victory-title">FACTORY EMPIRE!</h2>
            <p className="tagline">You hit the $10,000 goal. The boardroom is pleased.</p>
            <div className="stats-row">
              <div className="stat"><span id="victory-time" /><label>Time</label></div>
              <div className="stat"><span id="victory-earned" /><label>Total earned</label></div>
              <div className="stat"><span id="victory-machines" /><label>Machines</label></div>
            </div>
            <div className="screen-btns">
              <button id="btn-keep" className="big-btn">Keep playing</button>
              <button id="btn-restart-victory" className="big-btn ghost">Restart</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
