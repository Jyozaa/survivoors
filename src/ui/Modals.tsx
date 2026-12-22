import React from 'react';
import { X } from 'lucide-react';
import type { GameController } from '@/app/GameController';
import { useGameStore } from '@/app/gameStore';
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

  return (
    <>
      {/* Chronicle Journal Drawer */}
      {journalOpen && (
        <aside className="panel drawer-right hud-interactive" aria-label="Chronicle journal">
          <div className="drawer-header">
            <span className="drawer-title">Chronicle</span>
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
              journal.map((entry) => (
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
                      Day {entry.day} • {entry.timeOfDay}
                    </span>
                    <span style={{ textTransform: 'uppercase' }}>{entry.cause}</span>
                  </div>
                  <div className="journal-title">{entry.title}</div>
                  <div className="journal-detail">{entry.detail}</div>
                </button>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Settings Drawer */}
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

            {summary && (
              <div
                style={{
                  marginTop: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(33, 38, 33, 0.6)',
                  border: '1px solid var(--border)',
                }}
              >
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
                  <span>Intact Shelters</span>
                  <strong>
                    {summary.intactBuildings} / {summary.totalBuildings}
                  </strong>
                </div>
                <div className="inspector-kv">
                  <span>Communities / Projects</span>
                  <strong>
                    {summary.communityCount} • {summary.activeProjects}
                  </strong>
                </div>
                <div className="inspector-kv">
                  <span>Village Reserves</span>
                  <strong>
                    {Math.floor(summary.stocks.food)}F • {Math.floor(summary.stocks.wood)}W •{' '}
                    {Math.floor(summary.stocks.stone)}S
                  </strong>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Explicit Reset Confirmation Dialog */}
      {resetConfirmOpen && (
        <div className="modal-backdrop hud-interactive" role="dialog" aria-modal="true" aria-labelledby="reset-title">
          <div className="panel modal-card">
            <h2 id="reset-title" className="drawer-title" style={{ margin: '0 0 8px' }}>
              Reset Sleeping Mountain?
            </h2>
            <p style={{ margin: '0 0 16px', color: 'var(--text-secondary)', lineHeight: 1.5, fontSize: 13 }}>
              This restores the diorama to Day 1 before any terrain edits, lava deposits, or
              civilization changes. Saved snapshots in your browser are kept intact.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="icon-btn" onClick={() => setResetConfirmOpen(false)}>
                Cancel
              </button>
              <button className="action-btn" onClick={() => controller?.resetWorld()}>
                Reset World
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
