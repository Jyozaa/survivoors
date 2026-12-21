import React from 'react';
import {
  Activity,
  BookOpen,
  CloudRain,
  Compass,
  Eye,
  EyeOff,
  Flame,
  Hammer,
  Hand,
  Menu,
  Mountain,
  Pause,
  Pickaxe,
  Play,
  RotateCcw,
  Save,
  Settings,
  Upload,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { GameController } from '@/app/GameController';
import { useGameStore } from '@/app/gameStore';
import type { ToolId } from '@/core/types';

interface Props {
  controller: GameController | null;
}

const TOOLS: Array<{
  id: ToolId;
  label: string;
  keyHint: string;
  title: string;
  icon: React.FC<{ size?: number }>;
}> = [
  { id: 'inspect', label: 'Inspect', keyHint: '1', title: 'Inspect inhabitants, structures, terrain, or tap water (1)', icon: Hand },
  { id: 'impact', label: 'Impact', keyHint: '2', title: 'Strike terrain or structures into tumbling micro-voxels (2)', icon: Hammer },
  { id: 'carve', label: 'Carve', keyHint: '3', title: 'Drag continuously to carve channels or trenches (3)', icon: Pickaxe },
  { id: 'rain', label: 'Rain', keyHint: '4', title: 'Hold over terrain to gather rain clouds and add water (4)', icon: CloudRain },
  { id: 'quake', label: 'Quake', keyHint: '5', title: 'Trigger a localized tremor to destabilize slopes & spans (5)', icon: Activity },
  { id: 'volcano', label: 'Volcano', keyHint: '6', title: 'Inspect crater state or trigger volcanic eruption (6)', icon: Flame },
];

const SPEEDS = [0.25, 1, 2, 5, 10];

export const HudOverlay: React.FC<Props> = ({ controller }) => {
  const activeTool = useGameStore((s) => s.activeTool);
  const setActiveTool = useGameStore((s) => s.setActiveTool);
  const toolParams = useGameStore((s) => s.toolParams);
  const setToolParam = useGameStore((s) => s.setToolParam);
  const summary = useGameStore((s) => s.summary);
  const unreadJournal = useGameStore((s) => s.unreadJournalCount);
  const observationMode = useGameStore((s) => s.observationMode);
  const setObservationMode = useGameStore((s) => s.setObservationMode);
  const journalOpen = useGameStore((s) => s.journalOpen);
  const setJournalOpen = useGameStore((s) => s.setJournalOpen);
  const settingsOpen = useGameStore((s) => s.settingsOpen);
  const setSettingsOpen = useGameStore((s) => s.setSettingsOpen);
  const worldMenuOpen = useGameStore((s) => s.worldMenuOpen);
  const setWorldMenuOpen = useGameStore((s) => s.setWorldMenuOpen);
  const setResetConfirmOpen = useGameStore((s) => s.setResetConfirmOpen);
  const hintDismissed = useGameStore((s) => s.hintDismissed);
  const dismissHint = useGameStore((s) => s.dismissHint);
  const settings = useGameStore((s) => s.settings);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const saveMeta = useGameStore((s) => s.saveMeta);
  const toast = useGameStore((s) => s.toast);

  if (observationMode) {
    return (
      <div className="hud-layer">
        <button
          className="icon-btn panel hud-interactive obs-exit"
          onClick={() => setObservationMode(false)}
          aria-label="Exit observation mode"
          title="Exit observation mode (H or Esc)"
        >
          <Eye size={16} />
          <span>Show HUD</span>
        </button>
      </div>
    );
  }

  const volPhase = summary?.volcano.phase ?? 'DORMANT';
  const volDotClass =
    volPhase === 'ERUPTING'
      ? 'danger'
      : volPhase === 'UNREST' || volPhase === 'FLOWING'
      ? 'warn'
      : volPhase === 'QUIESCENT'
      ? 'muted'
      : '';

  const civStatus = summary?.settlementStatus ?? 'Stable';
  const civDotClass =
    civStatus === 'Evacuating'
      ? 'danger'
      : civStatus === 'Alert' || civStatus === 'Struggling' || civStatus === 'Recovering'
      ? 'warn'
      : civStatus === 'Abandoned'
      ? 'muted'
      : '';

  return (
    <div className="hud-layer">
      {/* Top Left: Wordmark + Scenario + World Menu */}
      <div className="top-left hud-interactive">
        <div className="panel brand-card">
          <div>
            <div className="brand-wordmark">survivoors</div>
            <div className="brand-scenario">Sleeping Mountain</div>
          </div>
          <div className="brand-divider" />
          <button
            className={`icon-btn ${worldMenuOpen ? 'active' : ''}`}
            style={{ border: 'none', background: 'transparent', padding: '0 6px', height: 30 }}
            onClick={() => setWorldMenuOpen(!worldMenuOpen)}
            aria-label="World menu"
            aria-expanded={worldMenuOpen}
            title="Save, load, reset, or recenter camera"
          >
            <Menu size={17} />
          </button>
        </div>

        {/* Mobile/narrow touch camera vs interact toggle */}
        <button
          className={`icon-btn panel touch-toggle ${settings.cameraTouchMode === 'camera' ? 'active' : ''}`}
          onClick={() =>
            updateSettings({
              cameraTouchMode: settings.cameraTouchMode === 'camera' ? 'interact' : 'camera',
            })
          }
          aria-label="Toggle touch camera mode"
          title="Switch 1-finger touch between interact and camera orbit"
        >
          <Compass size={16} />
          <span>{settings.cameraTouchMode === 'camera' ? 'Orbit' : 'Touch'}</span>
        </button>
      </div>

      {/* World Menu Dropdown */}
      {worldMenuOpen && (
        <div className="panel dropdown-menu hud-interactive" role="menu" aria-label="World actions">
          <div className="menu-meta">
            {saveMeta.exists
              ? `Saved: Day ${saveMeta.day ?? '?'} • ${saveMeta.populationAlive ?? 0} alive`
              : 'No local snapshot saved yet'}
          </div>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => {
              setWorldMenuOpen(false);
              void controller?.saveWorld();
            }}
          >
            <span>Save world snapshot</span>
            <Save size={15} />
          </button>
          <button
            className="menu-item"
            role="menuitem"
            disabled={!saveMeta.exists}
            onClick={() => {
              setWorldMenuOpen(false);
              void controller?.loadWorld();
            }}
          >
            <span>Load saved snapshot</span>
            <Upload size={15} />
          </button>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => {
              setWorldMenuOpen(false);
              controller?.resetCamera();
            }}
          >
            <span>Recenter diorama view</span>
            <Compass size={15} />
          </button>
          <button
            className="menu-item danger"
            role="menuitem"
            onClick={() => setResetConfirmOpen(true)}
          >
            <span>Reset Sleeping Mountain</span>
            <RotateCcw size={15} />
          </button>
        </div>
      )}

      {/* Top Center: Day/Time, Volcano State, Population & Truthful Settlement Status */}
      {summary && (
        <div className="panel top-center hud-interactive" aria-label="World status">
          <div className="status-item" title="Simulation day and time">
            <span className="status-mono">
              Day {summary.day} • {summary.timeString}
            </span>
          </div>
          <div className="brand-divider" style={{ height: 16 }} />
          <div className="status-item" title="Volcano state">
            <Mountain size={14} />
            <span className="status-pill">
              <span className={`status-dot ${volDotClass}`} />
              {volPhase.charAt(0) + volPhase.slice(1).toLowerCase()}
            </span>
          </div>
          <div className="brand-divider" style={{ height: 16 }} />
          <div className="status-item" title="Living inhabitants and settlement condition">
            <Users size={14} />
            <span className="status-mono">{summary.populationAlive}</span>
            <span className="status-pill">
              <span className={`status-dot ${civDotClass}`} />
              {civStatus}
            </span>
          </div>
        </div>
      )}

      {/* Top Right: Journal, Settings, Mute */}
      <div className="top-right hud-interactive">
        <button
          className={`icon-btn panel ${journalOpen ? 'active' : ''}`}
          style={{ position: 'relative' }}
          onClick={() => setJournalOpen(!journalOpen)}
          aria-label="Open chronicle journal"
          title="Chronicle Journal"
        >
          <BookOpen size={17} />
          <span className="btn-label-desktop">Chronicle</span>
          {unreadJournal > 0 && <span className="badge-dot" />}
        </button>
        <button
          className={`icon-btn panel ${settingsOpen ? 'active' : ''}`}
          onClick={() => setSettingsOpen(!settingsOpen)}
          aria-label="Open settings"
          title="Settings"
        >
          <Settings size={17} />
        </button>
        <button
          className={`icon-btn panel ${settings.muted ? 'active' : ''}`}
          onClick={() => updateSettings({ muted: !settings.muted })}
          aria-label={settings.muted ? 'Unmute audio' : 'Mute audio'}
          title={settings.muted ? 'Unmute audio' : 'Mute audio'}
        >
          {settings.muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
      </div>

      {/* Transient Event Toast */}
      {toast && (
        <div className="panel toast-notice" role="status" aria-live="polite">
          <span className="toast-title">{toast.title}</span>
          {toast.detail && <span className="toast-detail">{toast.detail}</span>}
        </div>
      )}

      {/* Bottom Center: Contextual Tool Parameters + 6-Tool Dock + Initial Hint */}
      <div className="bottom-center hud-interactive">
        {/* Contextual tool parameter bar (only shown for tools that use parameters) */}
        {activeTool === 'impact' && (
          <div className="panel tool-popover">
            <div className="slider-group">
              <label htmlFor="impact-radius">Radius</label>
              <input
                id="impact-radius"
                type="range"
                min={2}
                max={9}
                step={0.5}
                value={toolParams.impactRadius}
                onChange={(e) => setToolParam('impactRadius', parseFloat(e.target.value))}
              />
              <span className="slider-val">{toolParams.impactRadius.toFixed(1)}</span>
            </div>
            <div className="slider-group">
              <label htmlFor="impact-strength">Force</label>
              <input
                id="impact-strength"
                type="range"
                min={0.25}
                max={1}
                step={0.05}
                value={toolParams.impactStrength}
                onChange={(e) => setToolParam('impactStrength', parseFloat(e.target.value))}
              />
              <span className="slider-val">{Math.round(toolParams.impactStrength * 100)}%</span>
            </div>
          </div>
        )}

        {activeTool === 'carve' && (
          <div className="panel tool-popover">
            <div className="slider-group">
              <label htmlFor="carve-radius">Width</label>
              <input
                id="carve-radius"
                type="range"
                min={1.5}
                max={7}
                step={0.5}
                value={toolParams.carveRadius}
                onChange={(e) => setToolParam('carveRadius', parseFloat(e.target.value))}
              />
              <span className="slider-val">{toolParams.carveRadius.toFixed(1)}</span>
            </div>
            <div className="slider-group">
              <label htmlFor="carve-strength">Depth</label>
              <input
                id="carve-strength"
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={toolParams.carveStrength}
                onChange={(e) => setToolParam('carveStrength', parseFloat(e.target.value))}
              />
              <span className="slider-val">{Math.round(toolParams.carveStrength * 100)}%</span>
            </div>
          </div>
        )}

        {activeTool === 'rain' && (
          <div className="panel tool-popover">
            <div className="slider-group">
              <label htmlFor="rain-radius">Cloud Span</label>
              <input
                id="rain-radius"
                type="range"
                min={4}
                max={16}
                step={1}
                value={toolParams.rainRadius}
                onChange={(e) => setToolParam('rainRadius', parseFloat(e.target.value))}
              />
              <span className="slider-val">{toolParams.rainRadius}</span>
            </div>
            <span style={{ color: 'var(--text-muted)' }}>Hold LMB over terrain to pour</span>
          </div>
        )}

        {activeTool === 'quake' && (
          <div className="panel tool-popover">
            <div className="slider-group">
              <label htmlFor="quake-radius">Reach</label>
              <input
                id="quake-radius"
                type="range"
                min={8}
                max={20}
                step={1}
                value={toolParams.quakeRadius}
                onChange={(e) => setToolParam('quakeRadius', parseFloat(e.target.value))}
              />
              <span className="slider-val">{toolParams.quakeRadius}</span>
            </div>
            <div className="slider-group">
              <label htmlFor="quake-intensity">Intensity</label>
              <input
                id="quake-intensity"
                type="range"
                min={0.35}
                max={1}
                step={0.05}
                value={toolParams.quakeIntensity}
                onChange={(e) => setToolParam('quakeIntensity', parseFloat(e.target.value))}
              />
              <span className="slider-val">{Math.round(toolParams.quakeIntensity * 100)}%</span>
            </div>
            {summary && summary.quakeCooldown > 0 && (
              <span className="status-mono" style={{ color: 'var(--accent-gold)' }}>
                {summary.quakeCooldown.toFixed(1)}s
              </span>
            )}
          </div>
        )}

        {activeTool === 'volcano' && (
          <div className="panel tool-popover">
            <div className="slider-group">
              <label htmlFor="volc-intensity">Eruption Intensity</label>
              <input
                id="volc-intensity"
                type="range"
                min={0.35}
                max={1}
                step={0.05}
                value={toolParams.volcanoIntensity}
                onChange={(e) => setToolParam('volcanoIntensity', parseFloat(e.target.value))}
              />
              <span className="slider-val">{Math.round(toolParams.volcanoIntensity * 100)}%</span>
            </div>
            <button
              className="action-btn"
              disabled={
                summary ? summary.volcano.phase !== 'DORMANT' && summary.volcano.phase !== 'QUIESCENT' : false
              }
              onClick={() => controller?.triggerVolcanoFromUI()}
            >
              <Flame size={14} />
              <span>
                {volPhase === 'DORMANT' || volPhase === 'QUIESCENT'
                  ? 'Trigger Eruption'
                  : `Active: ${volPhase.charAt(0) + volPhase.slice(1).toLowerCase()}`}
              </span>
            </button>
          </div>
        )}

        {/* Primary 6-Tool Dock */}
        <div className="panel tool-dock" role="toolbar" aria-label="World interaction tools">
          {TOOLS.map((t) => {
            const Icon = t.icon;
            const isActive = activeTool === t.id;
            return (
              <button
                key={t.id}
                className={`tool-btn ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                title={t.title}
                onClick={() => {
                  controller?.audio.unlock();
                  controller?.audio.playUiTap();
                  setActiveTool(t.id);
                }}
              >
                <span className="tool-key">{t.keyHint}</span>
                <Icon size={18} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Dismissible discovery hint */}
        {settings.showToolHints && !hintDismissed && (
          <div className="hint-bar">
            <span>LMB interact • RMB orbit • Scroll zoom • Space pause</span>
            <button
              className="hint-dismiss"
              onClick={dismissHint}
              aria-label="Dismiss control hints"
              title="Dismiss hint"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Bottom Right: Pause, Simulation Speed, Observation Mode */}
      <div className="panel bottom-right hud-interactive" aria-label="Simulation speed controls">
        <button
          className={`speed-btn ${summary?.paused ? 'active' : ''}`}
          onClick={() => controller?.togglePause()}
          aria-label={summary?.paused ? 'Resume simulation' : 'Pause simulation'}
          title={summary?.paused ? 'Resume (Space)' : 'Pause (Space)'}
        >
          {summary?.paused ? <Play size={15} /> : <Pause size={15} />}
        </button>
        <div className="brand-divider" style={{ height: 18 }} />
        {SPEEDS.map((spd) => (
          <button
            key={spd}
            className={`speed-btn ${!summary?.paused && summary?.speed === spd ? 'active' : ''}`}
            onClick={() => controller?.setSpeed(spd)}
            aria-label={`Set simulation speed to ${spd}x`}
            title={`${spd}× speed`}
          >
            {spd}×
          </button>
        ))}
        <div className="brand-divider" style={{ height: 18 }} />
        <button
          className="speed-btn"
          onClick={() => setObservationMode(true)}
          aria-label="Enter observation mode"
          title="Observation mode (H)"
        >
          <EyeOff size={15} />
        </button>
      </div>
    </div>
  );
};
