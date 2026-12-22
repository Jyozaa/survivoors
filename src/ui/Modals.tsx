import React from 'react';
import { X } from 'lucide-react';
import type { GameController } from '@/app/GameController';
import { useGameStore } from '@/app/gameStore';
import { ERA_DEFS } from '@/civilization/technology';
import type { GraphicsQuality } from '@/core/types';

interface Props {
  controller: GameController | null;
}

export const Modals: React.FC<Props> = ({ controller }) => {
  const journalOpen = useGameStore((s) => s.journalOpen);
  const setJournalOpen = useGameStore((s) => s.setJournalOpen);
  const journal = useGameStore((s) => s.journal);

  const settingsOpen = useGameStore((s) => s.settingsOpen);
  const setSettingsOpen = useGameStore((s) => s.setSettingsOpen);
  const settings = useGameStore((s) => s.settings);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const summary = useGameStore((s) => s.summary);

  const resetConfirmOpen = useGameStore((s) => s.resetConfirmOpen);
  const setResetConfirmOpen = useGameStore((s) => s.setResetConfirmOpen);
  const pendingResetMode = useGameStore((s) => s.pendingResetMode);
  const setPendingResetMode = useGameStore((s) => s.setPendingResetMode);

  return (
    <>
      {/* Historical Chronicle Drawer */}
      {journalOpen && (
        <aside className="panel drawer-right hud-interactive" aria-label="Chronicle journal">
          <div className="drawer-header">
            <span className="drawer-title">Historical Chronicle</span>
            <button
              className="icon-btn"
              style={{ height: 30, minWidth: 30, padding: 0 }}
              onClick={() => setJournalOpen(false)}
              aria-label="Close chronicle"
            >
              <X size={16} />
            </button>
          </div>
          <div className="drawer-body">
            {journal.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>No events recorded yet.</p>
            ) : (
              journal.map((entry) => {
                const ed = ERA_DEFS[entry.era] ?? ERA_DEFS.founding;
                return (
                  <button
                    key={entry.id}
                    className="journal-entry"
                    onClick={() => {
                      if (entry.worldX !== undefined && entry.worldZ !== undefined) {
                        controller?.focusLocation(entry.worldX, entry.worldZ);
                      }
                    }}
                  >
                    <div className="journal-meta">
                      <span>
                        Year {entry.year ?? 1} • Era {ed.roman}
                      </span>
                      <span style={{ textTransform: 'uppercase' }}>{entry.category ?? entry.cause}</span>
                    </div>
                    <div className="journal-title">{entry.title}</div>
                    <div className="journal-detail">{entry.detail}</div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Settings & Telemetry Drawer */}
      {settingsOpen && (
        <aside className="panel drawer-right hud-interactive" aria-label="Settings">
          <div className="drawer-header">
            <span className="drawer-title">Settings</span>
            <button
              className="icon-btn"
              style={{ height: 30, minWidth: 30, padding: 0 }}
              onClick={() => setSettingsOpen(false)}
              aria-label="Close settings"
            >
              <X size={16} />
            </button>
          </div>
          <div className="drawer-body">
            <div className="setting-row">
              <span>Graphics Quality</span>
              <div className="segmented" role="group" aria-label="Graphics quality">
                {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
                  <button
                    key={q}
                    className={settings.quality === q ? 'active' : ''}
                    onClick={() => updateSettings({ quality: q })}
                  >
                    {q.charAt(0).toUpperCase() + q.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <label htmlFor="vol-master">Master Volume</label>
              <input
                id="vol-master"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.masterVolume}
                onChange={(e) => updateSettings({ masterVolume: parseFloat(e.target.value) })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="vol-ambient">Ambient Nature</label>
              <input
                id="vol-ambient"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.ambientVolume}
                onChange={(e) => updateSettings({ ambientVolume: parseFloat(e.target.value) })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="vol-fx">Effects & Impacts</label>
              <input
                id="vol-fx"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.effectsVolume}
                onChange={(e) => updateSettings({ effectsVolume: parseFloat(e.target.value) })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="chk-autoslow">Auto-Slow on Major Disasters</label>
              <input
                id="chk-autoslow"
                type="checkbox"
                checked={settings.autoSlowOnDisaster}
                onChange={(e) => updateSettings({ autoSlowOnDisaster: e.target.checked })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="chk-autoevents">Autonomous World Events</label>
              <input
                id="chk-autoevents"
                type="checkbox"
                checked={settings.autonomousEvents}
                onChange={(e) => updateSettings({ autonomousEvents: e.target.checked })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="chk-reduced">Reduced Motion (No Shake)</label>
              <input
                id="chk-reduced"
                type="checkbox"
                checked={settings.reducedMotion}
                onChange={(e) => updateSettings({ reducedMotion: e.target.checked })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="chk-hints">Show Control Hints</label>
              <input
                id="chk-hints"
                type="checkbox"
                checked={settings.showToolHints}
                onChange={(e) => updateSettings({ showToolHints: e.target.checked })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="chk-cinematic">Cinematic Observation Camera</label>
              <input
                id="chk-cinematic"
                type="checkbox"
                checked={settings.cinematicCamera}
                onChange={(e) => updateSettings({ cinematicCamera: e.target.checked })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="chk-debug">AI & Navigation Debug (D)</label>
              <input
                id="chk-debug"
                type="checkbox"
                checked={settings.debugOverlay}
                onChange={(e) => updateSettings({ debugOverlay: e.target.checked })}
              />
            </div>

            {/* Explicitly Badged Developer Scenario Verification Controls */}
            <div className="section-card" style={{ marginTop: 6 }}>
              <div className="section-heading">Scenario Verification [DEV]</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button
                  className="icon-btn"
                  style={{ fontSize: 11, height: 30 }}
                  onClick={() => controller?.devBottleneckTwoSurvivors()}
                >
                  [DEV] 2 Survivors
                </button>
                <button
                  className="icon-btn"
                  style={{ fontSize: 11, height: 30 }}
                  onClick={() => controller?.devJumpToEra('settlements')}
                >
                  [DEV] Era III Town
                </button>
                <button
                  className="icon-btn"
                  style={{ fontSize: 11, height: 30 }}
                  onClick={() => controller?.devJumpToEra('industrial')}
                >
                  [DEV] Era V Industry
                </button>
                <button
                  className="icon-btn"
                  style={{ fontSize: 11, height: 30 }}
                  onClick={() => controller?.devJumpToEra('tomorrow')}
                >
                  [DEV] Era VII Future
                </button>
              </div>
            </div>

            {summary && (
              <div className="section-card">
                <div className="inspector-kv">
                  <span>Island Volume</span>
                  <strong>
                    {summary.worldDims.x} × {summary.worldDims.z} × {summary.worldDims.y}
                  </strong>
                </div>
                <div className="inspector-kv">
                  <span>Frame Rate / P95</span>
                  <strong>
                    {summary.fps} FPS • {summary.frameTimeMsP95.toFixed(1)} ms
                  </strong>
                </div>
                <div className="inspector-kv">
                  <span>Sim Tick / Eff. Speed</span>
                  <strong>
                    {summary.simTickMs.toFixed(2)} ms • {summary.effectiveSpeed.toFixed(1)}×
                  </strong>
                </div>
                <div className="inspector-kv">
                  <span>Active Debris</span>
                  <strong>{summary.activeDebrisCount}</strong>
                </div>
                <div className="inspector-kv">
                  <span>Buildings / Projects</span>
                  <strong>
                    {summary.intactBuildings} • {summary.activeProjects} active
                  </strong>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Scenario / Reset Confirmation Dialog */}
      {resetConfirmOpen && (
        <div className="modal-backdrop hud-interactive" role="dialog" aria-modal="true" aria-labelledby="reset-title">
          <div className="panel modal-card">
            <h2 id="reset-title" className="drawer-title" style={{ margin: '0 0 10px' }}>
              Begin New World?
            </h2>
            <div className="segmented" style={{ width: '100%', marginBottom: 12 }}>
              <button
                style={{ flex: 1, padding: '7px 10px' }}
                className={pendingResetMode === 'campaign' ? 'active' : ''}
                onClick={() => setPendingResetMode('campaign')}
              >
                The First Ten (Campaign)
              </button>
              <button
                style={{ flex: 1, padding: '7px 10px' }}
                className={pendingResetMode === 'sandbox' ? 'active' : ''}
                onClick={() => setPendingResetMode('sandbox')}
              >
                Classic Sandbox (32)
              </button>
            </div>
            <p style={{ margin: '0 0 16px', color: 'var(--text-secondary)', lineHeight: 1.5, fontSize: 13 }}>
              {pendingResetMode === 'campaign'
                ? 'Starts in Year 1 with ten founders around a single campfire in an untouched wilderness. Saved snapshots remain intact.'
                : 'Starts with 32 villagers in an established valley village beneath Sleeping Mountain. Saved snapshots remain intact.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="icon-btn" onClick={() => setResetConfirmOpen(false)}>
                Cancel
              </button>
              <button
                className="icon-btn"
                onClick={() =>
                  controller?.startScenario(
                    pendingResetMode,
                    ((controller?.engine.seed ?? 42071) + 137) >>> 0
                  )
                }
              >
                New Seed
              </button>
              <button
                className="primary-gold-btn"
                onClick={() => controller?.startScenario(pendingResetMode)}
              >
                Start World
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
