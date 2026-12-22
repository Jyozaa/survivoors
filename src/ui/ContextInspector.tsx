import React from 'react';
import { Crosshair, X } from 'lucide-react';
import type { GameController } from '@/app/GameController';
import { useGameStore } from '@/app/gameStore';
import { getMaterial } from '@/world/materials';

interface Props {
  controller: GameController | null;
}

function Meter({ label, value, invert = false }: { label: string; value: number; invert?: boolean }) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const danger = invert ? clamped > 72 : clamped < 28;
  const warn = invert ? clamped > 45 : clamped < 55;
  const cls = danger ? 'danger' : warn ? 'warn' : '';
  return (
    <div className="meter-row">
      <span className="meter-label">{label}</span>
      <div className="meter-track">
        <div className={`meter-fill ${cls}`} style={{ width: `${clamped}%` }} />
      </div>
      <span className="status-mono" style={{ width: 28, textAlign: 'right', fontSize: 11 }}>
        {clamped}
      </span>
    </div>
  );
}

export const ContextInspector: React.FC<Props> = ({ controller }) => {
  const selection = useGameStore((s) => s.selection);
  const setSelection = useGameStore((s) => s.setSelection);
  const followingId = useGameStore((s) => s.followingVillagerId);
  const observationMode = useGameStore((s) => s.observationMode);
  const debugOverlay = useGameStore((s) => s.settings.debugOverlay);
  useGameStore((s) => s.summary?.tick);

  if (!selection || !controller || observationMode) return null;

  const engine = controller.engine;

  const close = () => {
    controller.followVillager(null);
    setSelection(null);
  };

  if (selection.kind === 'villager' && selection.id) {
    const v = engine.civ.villagers.find((c) => c.id === selection.id);
    if (!v) return null;
    const home = v.homeId ? engine.civ.structures.find((s) => s.id === v.homeId) : null;
    const isFollowing = followingId === v.id;

    return (
      <aside className="panel context-inspector hud-interactive" aria-label="Inhabitant inspector">
        <div className="inspector-header">
          <div>
            <div className="inspector-title">
              {v.name} — {v.role.charAt(0).toUpperCase() + v.role.slice(1)}
            </div>
            <div className="inspector-sub">
              {v.status === 'deceased' ? 'Lost' : home ? home.name : 'Unsheltered'} •{' '}
              {v.actionPhase.charAt(0).toUpperCase() + v.actionPhase.slice(1)}
              {v.injured ? ' • Injured' : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            {v.status !== 'deceased' && (
              <button
                className={`icon-btn ${isFollowing ? 'active' : ''}`}
                style={{ height: 28, minWidth: 28, padding: '0 7px' }}
                onClick={() => controller.followVillager(isFollowing ? null : v.id)}
                title={isFollowing ? 'Stop following (Esc)' : 'Follow with camera'}
                aria-label="Follow inhabitant with camera"
              >
                <Crosshair size={14} />
              </button>
            )}
            <button
              className="icon-btn"
              style={{ height: 28, minWidth: 28, padding: 0 }}
              onClick={close}
              aria-label="Close inspector"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="inspector-goal">
          <div>{v.goalLabel}</div>
          {v.reasonLabel && (
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
              {v.reasonLabel}
            </div>
          )}
        </div>

        <div className="inspector-kv" style={{ marginBottom: 6 }}>
          <span>Destination</span>
          <strong>{v.destinationLabel}</strong>
        </div>

        {v.status !== 'deceased' && (
          <>
            <Meter label="Health" value={v.health} />
            <Meter label="Energy" value={v.energy} />
            <Meter label="Hunger" value={v.hunger} invert />
            <Meter label="Thirst" value={v.thirst} invert />
            {v.fear > 6 && <Meter label="Fear" value={v.fear} invert />}
            {v.carryingKind !== 'none' && v.carryingAmount > 0 && (
              <div className="inspector-kv" style={{ marginTop: 6 }}>
                <span>Carrying</span>
                <strong>
                  {v.carryingAmount} {v.carryingKind}
                </strong>
              </div>
            )}

            {v.history && v.history.length > 0 && (
              <div style={{ marginTop: 8, paddingTop: 7, borderTop: '1px solid var(--border)' }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 3, textTransform: 'uppercase' }}>
                  Personal History
                </div>
                {v.history.slice(-3).reverse().map((h, i) => (
                  <div key={`${h.day}-${i}`} style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                    Day {h.day}: {h.text}
                  </div>
                ))}
              </div>
            )}

            {/* Toggleable AI / Navigation Debug Breakdown */}
            {debugOverlay && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <div className="inspector-kv">
                  <span>Path / Stuck</span>
                  <strong>
                    {v.pathStatus} ({v.path.length - v.pathIndex} wp • s:{v.stuckTicks})
                  </strong>
                </div>
                {v.lastUtilityScores.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 3, textTransform: 'uppercase' }}>
                      Utility Evaluation
                    </div>
                    {v.lastUtilityScores.slice(0, 5).map((u, idx) => (
                      <div key={`${u.action}-${idx}`} className="inspector-kv" style={{ fontSize: 11, padding: '1px 0' }}>
                        <span>
                          {u.action}
                          {u.status === 'rejected' || u.status === 'unreachable'
                            ? ` (${u.reason || u.status})`
                            : ''}
                        </span>
                        <strong
                          style={{
                            color:
                              u.status === 'chosen'
                                ? 'var(--accent-gold)'
                                : u.status === 'unreachable'
                                  ? 'var(--accent-lava)'
                                  : undefined,
                          }}
                        >
                          {u.score.toFixed(2)}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </aside>
    );
  }

  if (selection.kind === 'wildlife' && selection.id) {
    const w = engine.civ.wildlife.find((c) => c.id === selection.id);
    if (!w) return null;
    return (
      <aside className="panel context-inspector hud-interactive" aria-label="Wildlife inspector">
        <div className="inspector-header">
          <div>
            <div className="inspector-title">
              {w.species === 'rabbit' ? 'Meadow Rabbit' : 'Valley Bird'}
            </div>
            <div className="inspector-sub">Wild inhabitant</div>
          </div>
          <button
            className="icon-btn"
            style={{ height: 28, minWidth: 28, padding: 0 }}
            onClick={close}
            aria-label="Close inspector"
          >
            <X size={14} />
          </button>
        </div>
        <div className="inspector-kv">
          <span>Behavior</span>
          <strong>{w.alive ? w.state : 'Lost'}</strong>
        </div>
      </aside>
    );
  }

  if (selection.kind === 'structure' && selection.id) {
    const s = engine.civ.structures.find((st) => st.id === selection.id);
    if (!s) return null;
    const stateLabel =
      s.state === 'under_construction'
        ? `Building (${Math.round(s.buildProgress * 100)}%)`
        : s.state.charAt(0).toUpperCase() + s.state.slice(1);
    return (
      <aside className="panel context-inspector hud-interactive" aria-label="Structure inspector">
        <div className="inspector-header">
          <div>
            <div className="inspector-title">{s.name}</div>
            <div className="inspector-sub">{s.kind.charAt(0).toUpperCase() + s.kind.slice(1)}</div>
          </div>
          <button
            className="icon-btn"
            style={{ height: 28, minWidth: 28, padding: 0 }}
            onClick={close}
            aria-label="Close inspector"
          >
            <X size={14} />
          </button>
        </div>
        <Meter label="Integrity" value={s.integrity * 100} />
        <div className="inspector-kv">
          <span>Condition</span>
          <strong>{stateLabel}</strong>
        </div>
        {s.shelterCapacity > 0 && (
          <div className="inspector-kv">
            <span>Shelter Capacity</span>
            <strong>{s.state === 'ruined' ? 0 : s.shelterCapacity}</strong>
          </div>
        )}
        {(s.kind === 'storehouse' ||
          s.kind === 'barn' ||
          s.kind === 'camp' ||
          s.inventory.food + s.inventory.wood + s.inventory.stone > 0) && (
          <div className="inspector-kv">
            <span>Local Inventory</span>
            <strong>
              {Math.floor(s.inventory.food)}F • {Math.floor(s.inventory.wood)}W • {Math.floor(s.inventory.stone)}S
            </strong>
          </div>
        )}
        {s.farm && (
          <>
            <div className="inspector-kv">
              <span>Crop Stage</span>
              <strong>
                {s.farm.stage.charAt(0).toUpperCase() + s.farm.stage.slice(1)} ({Math.round(s.farm.growthProgress * 100)}%)
              </strong>
            </div>
            {s.farm.stage === 'mature' && (
              <div className="inspector-kv">
                <span>Harvest Ready</span>
                <strong>{Math.round(s.farm.yieldReady)} food</strong>
              </div>
            )}
          </>
        )}
        <div className="inspector-kv">
          <span>Structure Voxels</span>
          <strong>
            {s.currentVoxels} / {s.initialVoxels}
          </strong>
        </div>
        {debugOverlay && (
          <div className="inspector-kv">
            <span>Interaction Points</span>
            <strong>{s.interactionPoints.length}</strong>
          </div>
        )}
      </aside>
    );
  }

  const vx = Math.max(0, Math.min(engine.world.sizeX - 1, Math.floor(selection.x)));
  const vy = Math.max(0, Math.min(engine.world.sizeY - 1, Math.floor(selection.y)));
  const vz = Math.max(0, Math.min(engine.world.sizeZ - 1, Math.floor(selection.z)));
  const matId = engine.world.get(vx, vy, vz);
  const mat = getMaterial(matId);
  const waterD = engine.fluids.getWaterAt(vx, vz);
  const lavaD = engine.fluids.getLavaAt(vx, vz);
  const heat = engine.fluids.getHeatAt(vx, vz);
  const stocks = engine.civ.stocks;

  return (
    <aside className="panel context-inspector hud-interactive" aria-label="Terrain inspector">
      <div className="inspector-header">
        <div>
          <div className="inspector-title">{waterD > 0.12 ? 'Surface Water' : mat.name}</div>
          <div className="inspector-sub">
            Cell ({vx}, {vy}, {vz})
          </div>
        </div>
        <button
          className="icon-btn"
          style={{ height: 28, minWidth: 28, padding: 0 }}
          onClick={close}
          aria-label="Close inspector"
        >
          <X size={14} />
        </button>
      </div>
      <div className="inspector-kv">
        <span>Elevation</span>
        <strong>{engine.world.getSurfaceHeight(vx, vz)} vox</strong>
      </div>
      {waterD > 0.05 && (
        <div className="inspector-kv">
          <span>Water Depth</span>
          <strong>{waterD.toFixed(2)}</strong>
        </div>
      )}
      {lavaD > 0.02 && (
        <div className="inspector-kv">
          <span>Molten Lava</span>
          <strong style={{ color: 'var(--accent-lava)' }}>{lavaD.toFixed(2)}</strong>
        </div>
      )}
      {heat > 0.04 && (
        <div className="inspector-kv">
          <span>Ground Heat</span>
          <strong style={{ color: 'var(--accent-gold)' }}>{Math.round(heat * 100)}%</strong>
        </div>
      )}
      <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
        <div className="inspector-kv">
          <span>Village Reserves</span>
          <strong>
            {Math.floor(stocks.food)}F • {Math.floor(stocks.wood)}W • {Math.floor(stocks.stone)}S
          </strong>
        </div>
      </div>
    </aside>
  );
};
