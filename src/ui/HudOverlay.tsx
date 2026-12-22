import React from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  CloudRain,
  Compass,
  Eye,
  EyeOff,
  Flame,
  GitBranch,
  Hammer,
  Hand,
  Layers,
  Menu,
  Mountain,
  Pause,
  Pickaxe,
  Play,
  RotateCcw,
  Save,
  Settings,
  Sprout,
  Upload,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { GameController } from '@/app/GameController';
import { useGameStore } from '@/app/gameStore';
import { ERA_DEFS } from '@/civilization/technology';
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
  { id: 'inspect', label: 'Inspect', keyHint: '1', title: 'Inspect citizens, lineage, buildings, or terrain (1)', icon: Hand },
  { id: 'terraform', label: 'Earth', keyHint: '2', title: 'Raise flood levees & terraces or lower basins (2)', icon: Layers },
  { id: 'carve', label: 'Carve', keyHint: '3', title: 'Drag to carve irrigation channels or river diversions (3)', icon: Pickaxe },
  { id: 'rain', label: 'Rain', keyHint: '4', title: 'Hold over terrain to summon rain and replenish water (4)', icon: CloudRain },
  { id: 'nurture', label: 'Nurture', keyHint: '5', title: 'Restore fertile soil, wild berries, saplings & clean air (5)', icon: Sprout },
  { id: 'impact', label: 'Impact', keyHint: '6', title: 'Strike terrain or structures into tumbling micro-voxels (6)', icon: Hammer },
  { id: 'quake', label: 'Quake', keyHint: '7', title: 'Trigger a seismic tremor across slopes & structures (7)', icon: Activity },
  { id: 'volcano', label: 'Volcano', keyHint: '8', title: 'Inspect crater state or trigger volcanic eruption (8)', icon: Flame },
];

const SPEEDS = [0.5, 1, 4, 12, 30];

export const HudOverlay: React.FC<Props> = ({ controller }) => {
  const activeTool = useGameStore((s) => s.activeTool);
  const setActiveTool = useGameStore((s) => s.setActiveTool);
  const toolParams = useGameStore((s) => s.toolParams);
  const setToolParam = useGameStore((s) => s.setToolParam);
  const summary = useGameStore((s) => s.summary);
  const unreadJournal = useGameStore((s) => s.unreadJournalCount);
  const observationMode = useGameStore((s) => s.observationMode);
  const setObservationMode = useGameStore((s) => s.setObservationMode);
  const progressionOpen = useGameStore((s) => s.progressionOpen);
  const setProgressionOpen = useGameStore((s) => s.setProgressionOpen);
  const demographicsOpen = useGameStore((s) => s.demographicsOpen);
  const setDemographicsOpen = useGameStore((s) => s.setDemographicsOpen);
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

  const civStatus = summary?.settlementStatus ?? 'Founding';
  const civDotClass =
    civStatus === 'Evacuating' || civStatus === 'Declining'
      ? 'danger'
      : civStatus === 'Alert' || civStatus === 'Struggling' || civStatus === 'Recovering' || civStatus === 'Displaced'
      ? 'warn'
      : civStatus === 'Abandoned'
      ? 'muted'
      : '';

  const eraDef = summary ? ERA_DEFS[summary.era] : ERA_DEFS.founding;

  return (
    <div className="hud-layer">
      {/* Unified Responsive Top Header Row (Zero overlap at any viewport width) */}
      <header className="top-bar-row">
        {/* Top Left: Wordmark + Campaign Label + World Menu */}
        <div className="top-left hud-interactive">
        <div className="panel brand-card">
          <div>
            <div className="brand-wordmark">survivoors</div>
            <div className="brand-scenario">
              {summary?.scenarioMode === 'sandbox' ? 'Classic Sandbox' : 'The First Ten'}
            </div>
          </div>
          <div className="brand-divider" />
          <button
            className={`icon-btn ${worldMenuOpen ? 'active' : ''}`}
            style={{ border: 'none', background: 'transparent', padding: '0 6px', height: 30 }}
            onClick={() => setWorldMenuOpen(!worldMenuOpen)}
            aria-label="World menu"
            aria-expanded={worldMenuOpen}
            title="New campaign, save, load, or recenter camera"
          >
            <Menu size={17} />
          </button>
        </div>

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

      {/* Top Center: Era, Historical Year, Volcano, Population & Active Warning */}
      {summary && (
        <div className="panel top-center hud-interactive" aria-label="Civilization status">
          <button
            className="era-pill-btn"
            onClick={() => setProgressionOpen(!progressionOpen)}
            title="Open Technological Eras & Discovery Graph (T)"
          >
            <span className="era-roman">ERA {eraDef.roman}</span>
            <span>{eraDef.shortName}</span>
          </button>
          <div className="brand-divider" style={{ height: 16 }} />
          <div className="status-item" title={`Day ${summary.day} • ${summary.timeString}`}>
            <span className="status-mono">Year {summary.year}</span>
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
          <button
            className="status-item status-btn-inline"
            onClick={() => setDemographicsOpen(!demographicsOpen)}
            title="Open Society, Demographics & Infrastructure (P)"
          >
            <Users size={14} />
            <span className="status-mono">{summary.populationAlive}</span>
            <span className="status-pill">
              <span className={`status-dot ${civDotClass}`} />
              {civStatus}
            </span>
          </button>
          {summary.activeWarning && (
            <>
              <div className="brand-divider" style={{ height: 16 }} />
              <span className="warning-pill" title="Active civilization challenge">
                <AlertTriangle size={12} />
                <span>{summary.activeWarning}</span>
              </span>
            </>
          )}
        </div>
      )}

      {/* Top Right: Eras/Tech, Society/Demographics, Chronicle, Settings, Mute */}
      <div className="top-right hud-interactive">
        <button
          className={`icon-btn panel ${progressionOpen ? 'active' : ''}`}
          onClick={() => setProgressionOpen(!progressionOpen)}
          aria-label="Open technology and era progression"
          title="Eras & Technology Graph (T)"
        >
          <GitBranch size={16} />
          <span className="btn-label-desktop">
            Tech {summary ? `${summary.discoveredTechCount}/${summary.totalTechCount}` : ''}
          </span>
        </button>
        <button
          className={`icon-btn panel ${demographicsOpen ? 'active' : ''}`}
          onClick={() => setDemographicsOpen(!demographicsOpen)}
          aria-label="Open society and demographics"
          title="Society, Economy & Ecology (P)"
        >
          <BarChart3 size={16} />
          <span className="btn-label-desktop">Society</span>
        </button>
        <button
          className={`icon-btn panel ${journalOpen ? 'active' : ''}`}
          style={{ position: 'relative' }}
          onClick={() => setJournalOpen(!journalOpen)}
          aria-label="Open chronicle journal"
          title="Historical Chronicle (J)"
        >
          <BookOpen size={16} />
          <span className="btn-label-desktop">Chronicle</span>
          {unreadJournal > 0 && <span className="badge-dot" />}
        </button>
        <button
          className={`icon-btn panel ${settingsOpen ? 'active' : ''}`}
          onClick={() => setSettingsOpen(!settingsOpen)}
          aria-label="Open settings"
          title="Settings"
        >
          <Settings size={16} />
        </button>
        <button
          className={`icon-btn panel ${settings.muted ? 'active' : ''}`}
          onClick={() => updateSettings({ muted: !settings.muted })}
          aria-label={settings.muted ? 'Unmute audio' : 'Mute audio'}
          title={settings.muted ? 'Unmute audio' : 'Mute audio'}
        >
          {settings.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
      </div>
      </header>

      {/* World Menu Dropdown */}
      {worldMenuOpen && (
        <div className="panel dropdown-menu hud-interactive" role="menu" aria-label="World actions">
          <div className="menu-meta">
            {saveMeta.exists
              ? `Saved: Yr ${saveMeta.year ?? 1} • ${saveMeta.populationAlive ?? 0} alive`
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
            <span>Save civilization snapshot</span>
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
            <span>Recenter diorama view (R)</span>
            <Compass size={15} />
          </button>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => setResetConfirmOpen(true, 'campaign')}
          >
            <span>New Campaign: The First Ten</span>
            <RotateCcw size={15} />
          </button>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => setResetConfirmOpen(true, 'sandbox')}
          >
            <span>Classic Village Sandbox (32)</span>
            <Users size={15} />
          </button>
        </div>
      )}

      {/* Transient Event Toast */}
      {toast && (
        <div className="panel toast-notice" role="status" aria-live="polite">
          <span className="toast-title">{toast.title}</span>
          {toast.detail && <span className="toast-detail">{toast.detail}</span>}
        </div>
      )}

      {/* Bottom Center: Contextual Divine Parameters + 8-Tool Dock */}
      <div className="bottom-center hud-interactive">
        {activeTool === 'terraform' && (
          <div className="panel tool-popover">
            <div className="segmented" role="group" aria-label="Shape earth mode">
              <button
                className={toolParams.terraformMode === 'raise' ? 'active' : ''}
                onClick={() => setToolParam('terraformMode', 'raise')}
              >
                Raise Earth
              </button>
              <button
                className={toolParams.terraformMode === 'lower' ? 'active' : ''}
                onClick={() => setToolParam('terraformMode', 'lower')}
              >
                Lower Earth
              </button>
            </div>
            <div className="slider-group">
              <label htmlFor="terra-radius">Radius</label>
              <input
                id="terra-radius"
                type="range"
                min={2}
                max={9}
                step={0.5}
                value={toolParams.terraformRadius}
                onChange={(e) => setToolParam('terraformRadius', parseFloat(e.target.value))}
              />
              <span className="slider-val">{toolParams.terraformRadius.toFixed(1)}</span>
            </div>
          </div>
        )}

        {activeTool === 'nurture' && (
          <div className="panel tool-popover">
            <div className="slider-group">
              <label htmlFor="nurture-radius">Blessing Span</label>
              <input
                id="nurture-radius"
                type="range"
                min={3}
                max={12}
                step={0.5}
                value={toolParams.nurtureRadius}
                onChange={(e) => setToolParam('nurtureRadius', parseFloat(e.target.value))}
              />
              <span className="slider-val">{toolParams.nurtureRadius.toFixed(1)}</span>
            </div>
            <span style={{ color: 'var(--text-muted)' }}>Restores soil, wild berries & saplings</span>
          </div>
        )}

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

        {/* Primary 8-Tool Divine Dock */}
        <div className="panel tool-dock" role="toolbar" aria-label="Divine intervention tools">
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
                <Icon size={17} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {settings.showToolHints && !hintDismissed && (
          <div className="hint-bar">
            <span>LMB intervene • RMB orbit • Scroll zoom • T tech • P society • Space pause</span>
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

      {/* Bottom Right: Multi-Timescale Clock Controls (Pause, 0.5x .. 30x Historical Acceleration) */}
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
            title={spd === 30 ? '30× Historical Acceleration (~1 yr/sec)' : `${spd}× speed`}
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
