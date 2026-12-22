import { AudioEngine } from '@/audio/AudioEngine';
import { ERA_DEFS } from '@/civilization/technology';
import type { EraId, ScenarioMode, ToolId } from '@/core/types';
import { getSaveMeta, loadWorldSnapshot, saveWorldSnapshot } from '@/persistence/saveSystem';
import { type BrushHoverState, DioramaScene } from '@/rendering/DioramaScene';
import { SimulationEngine } from '@/simulation/SimulationEngine';
import { getMaterial } from '@/world/materials';
import { useGameStore } from './gameStore';

const TOOL_HOTKEYS: Record<string, ToolId> = {
  '1': 'inspect',
  '2': 'terraform',
  '3': 'carve',
  '4': 'rain',
  '5': 'nurture',
  '6': 'impact',
  '7': 'quake',
  '8': 'volcano',
};

/**
 * Coordinates the Three.js render loop, multi-timescale SimulationEngine,
 * AudioEngine, divine tools, pointer/touch/keyboard input, and React HUD updates.
 */
export class GameController {
  readonly engine: SimulationEngine;
  readonly scene: DioramaScene;
  readonly audio: AudioEngine;

  private canvas: HTMLCanvasElement;
  private rafId = 0;
  private lastFrameTime = 0;
  private summaryAccum = 0;
  private toastTimeout: number | null = null;
  private destroyed = false;

  // Pointer & gesture state
  private hover: BrushHoverState = { visible: false, hit: null, waterHit: null };
  private draggingMode: 'none' | 'orbit' | 'pan' | 'carve' | 'rain' | 'terraform' | 'nurture' = 'none';
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastCarvePt: { x: number; y: number; z: number } | null = null;
  private lastStrokeTime = 0;
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;

  private unsubStore: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const settings = useGameStore.getState().settings;

    this.engine = new SimulationEngine(42071, 'campaign');
    this.engine.debris.setQualityCap(settings.quality);
    this.engine.autoSlowOnDisaster = settings.autoSlowOnDisaster;
    this.engine.autonomousEventsEnabled = settings.autonomousEvents;
    this.scene = new DioramaScene(canvas, this.engine, settings);
    this.audio = new AudioEngine(settings);

    this.wireEngineEvents();
    this.bindInputListeners();

    this.unsubStore = useGameStore.subscribe((state, prev) => {
      if (state.settings !== prev.settings) {
        this.scene.applySettings(state.settings);
        this.engine.debris.setQualityCap(state.settings.quality);
        this.engine.autoSlowOnDisaster = state.settings.autoSlowOnDisaster;
        this.engine.autonomousEventsEnabled = state.settings.autonomousEvents;
        this.audio.updateSettings(state.settings);
      }
      if (state.selection !== prev.selection) {
        this.engine.selectedVillagerId =
          state.selection?.kind === 'villager' ? state.selection.id ?? null : null;
      }
      if (state.toolParams.volcanoIntensity !== prev.toolParams.volcanoIntensity) {
        this.engine.volcano.setIntensity(state.toolParams.volcanoIntensity);
      }
    });

    // Initial HUD snapshot & save slot check
    useGameStore.getState().setSummary(this.engine.getSummary(60, 16.6));
    useGameStore.getState().setJournal(this.engine.journal.getEntries(), false);
    useGameStore.getState().setReady(true);
    void getSaveMeta().then((meta) => useGameStore.getState().setSaveMeta(meta));

    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  private wireEngineEvents(): void {
    const pushJournal = (toastTitle?: string, toastDetail?: string) => {
      const entries = this.engine.journal.getEntries();
      useGameStore.getState().setJournal(entries, true);
      if (toastTitle) this.notify(toastTitle, toastDetail);
    };

    this.engine.events.on('impact_triggered', ({ materialId, removedCount }) => {
      const mat = getMaterial(materialId);
      this.audio.playImpact(mat.sound, Math.min(1, 0.35 + removedCount / 80));
    });

    this.engine.events.on('carve_triggered', ({ materialId }) => {
      const mat = getMaterial(materialId);
      this.audio.playImpact(mat.sound, 0.32);
    });

    this.engine.events.on('terraform_triggered', ({ mode }) => {
      this.audio.playImpact('dirt', mode === 'raise' ? 0.36 : 0.28);
    });

    this.engine.events.on('nurture_triggered', () => {
      this.audio.playImpact('foliage', 0.35);
    });

    this.engine.events.on('water_ripple', () => {
      this.audio.playWaterPlop();
    });

    this.engine.events.on('water_lava_steam', () => {
      this.audio.playSteamHiss();
    });

    this.engine.events.on('quake_triggered', ({ intensity, collapsed }) => {
      this.audio.playQuake(intensity);
      if (collapsed > 0) pushJournal('Ground tremor', `${collapsed} micro-voxels loosened.`);
    });

    this.engine.events.on('volcano_phase_changed', ({ to }) => {
      if (to === 'UNREST') pushJournal('Sleeping Mountain stirs', 'Tremors and steam rise from the crater.');
      else if (to === 'ERUPTING') pushJournal('Eruption began', 'Lava and volcanic rock spill toward the valley.');
      else if (to === 'QUIESCENT') pushJournal('Eruption subsiding', 'Lava cools into permanent dark basalt.');
      else pushJournal();
    });

    this.engine.events.on('structure_damaged', ({ name, kind, state }) => {
      if (state === 'ruined' && kind === 'bridge') {
        pushJournal(`${name} collapsed`, 'Crossing is now impassable.');
      } else if (state === 'ruined') {
        pushJournal();
      }
    });

    this.engine.events.on('camp_established', () => {
      pushJournal();
    });

    this.engine.events.on('shelter_built', ({ name, isLandmark }) => {
      if (isLandmark) {
        pushJournal(`Landmark built: ${name}`, 'A lasting monument of this era now stands.');
      } else {
        pushJournal();
      }
    });

    this.engine.events.on('first_household', ({ names }) => {
      pushJournal('First household formed', `${names} established a family hearth.`);
    });

    this.engine.events.on('child_born', ({ name, birthsTotal, wasBottleneck }) => {
      if (birthsTotal === 1) {
        pushJournal(`First child born: ${name}`, 'A new generation awakens beneath Sleeping Mountain.');
      } else if (wasBottleneck) {
        pushJournal(`Lineage endures: ${name}`, 'Survivors welcomed a child after calamity.');
      } else {
        pushJournal();
      }
    });

    this.engine.events.on('villager_lost', ({ name, isFounder, cause }) => {
      if (isFounder) {
        pushJournal(`Founder ${name} passed`, `Remembered by descendants (${cause}).`);
      } else {
        pushJournal();
      }
    });

    this.engine.events.on('tech_discovered', ({ name, description }) => {
      this.audio.playUiTap();
      pushJournal(`Discovered ${name}`, description);
    });

    this.engine.events.on('era_advanced', ({ roman, eraName, year }) => {
      this.audio.playUiTap();
      pushJournal(`Era ${roman}: ${eraName}`, `Reached in Year ${year}.`);
    });

    this.engine.events.on('population_milestone', ({ population }) => {
      pushJournal(`Population reached ${population}`, 'The settlement grows across generations.');
    });

    this.engine.events.on('settlement_relocated', () => {
      pushJournal('Settlement relocated', 'Inhabitants established a safer civic center.');
    });

    this.engine.events.on('campaign_victory', ({ year }) => {
      pushJournal('The Age of Tomorrow', `Achieved in Year ${year}!`);
    });

    this.engine.events.on('settlement_abandoned', () => {
      pushJournal('The valley fell quiet', 'No human inhabitants remain.');
    });

    this.engine.events.on('autonomous_event', ({ title, detail, isDisaster }) => {
      if (isDisaster) {
        pushJournal(title, detail);
      } else {
        pushJournal();
      }
    });

    this.engine.events.on('auto_slow_triggered', ({ reason, newSpeed }) => {
      this.notify(`${reason} — slowed to ${newSpeed}×`, 'Auto-slow on major events is active.');
    });

    this.engine.events.on('river_diverted', () => {
      pushJournal('Water found a new path', 'Terrain changes redirected surface flow.');
    });
  }

  notify(title: string, detail?: string): void {
    useGameStore.getState().showToast(title, detail);
    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => {
      useGameStore.getState().clearToast();
      this.toastTimeout = null;
    }, 3600);
  }

  private loop = (now: number): void => {
    if (this.destroyed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const realDt = Math.min(0.1, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    // 1. Advance fixed-timestep simulation
    this.engine.advanceFrame(realDt);

    // 2. Update audio mix continuously
    this.audio.applyMix(
      this.engine.paused,
      this.engine.volcano.phase,
      this.engine.getActiveRain() !== null
    );

    // 3. Update brush forecast ring & render diorama frame
    const state = useGameStore.getState();
    const radius = this.getActiveToolRadius();
    this.scene.updateBrushPreview(state.activeTool, radius, this.hover, this.engine);
    this.scene.renderFrame(realDt, this.engine, state.selection, state.settings, state.observationMode);

    // 4. Push throttled HUD summary (~8 Hz)
    this.summaryAccum += realDt;
    if (this.summaryAccum >= 0.12) {
      this.summaryAccum = 0;
      const summary = this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95);
      state.setSummary(summary);

      if (state.followingVillagerId && !this.scene.getFollowVillagerId()) {
        state.setFollowingVillagerId(null);
      }
    }
  };

  private getActiveToolRadius(): number {
    const { activeTool, toolParams } = useGameStore.getState();
    switch (activeTool) {
      case 'terraform':
        return toolParams.terraformRadius;
      case 'nurture':
        return toolParams.nurtureRadius;
      case 'impact':
        return toolParams.impactRadius;
      case 'carve':
        return toolParams.carveRadius;
      case 'rain':
        return toolParams.rainRadius;
      case 'quake':
        return toolParams.quakeRadius;
      default:
        return 1.6;
    }
  }

  // --- Public UI Actions ---

  dismissIntro(): void {
    this.audio.unlock();
    this.audio.playUiTap();
    this.engine.civ.dismissIntro();
    useGameStore.getState().setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
  }

  continuePostVictory(): void {
    this.audio.unlock();
    this.audio.playUiTap();
    this.engine.civ.continuePostVictorySandbox();
    useGameStore.getState().setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
    this.notify('Post-Victory Sandbox active', 'Guide your futuristic civilization freely across the centuries.');
  }

  setPaused(paused: boolean): void {
    this.audio.unlock();
    this.audio.playUiTap();
    this.engine.setPaused(paused);
    if (paused) this.stopActiveToolDrag();
    useGameStore.getState().setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
  }

  togglePause(): void {
    this.setPaused(!this.engine.paused);
  }

  setSpeed(speed: number): void {
    this.audio.unlock();
    this.audio.playUiTap();
    this.engine.setSpeed(speed);
    if (this.engine.paused) this.engine.setPaused(false);
    useGameStore.getState().setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
  }

  triggerVolcanoFromUI(): void {
    this.audio.unlock();
    if (this.engine.paused) {
      this.notify('Simulation is paused', 'Resume time to trigger the eruption.');
      return;
    }
    const intensity = useGameStore.getState().toolParams.volcanoIntensity;
    if (!this.engine.volcano.canTrigger()) {
      this.notify('Volcano already active', `Current phase: ${this.engine.volcano.phase.toLowerCase()}.`);
      return;
    }
    this.engine.triggerVolcano(intensity);
  }

  followVillager(id: string | null): void {
    this.scene.setFollowVillager(id);
    useGameStore.getState().setFollowingVillagerId(id);
  }

  selectCitizenById(id: string): void {
    const v = this.engine.civ.villagers.find((c) => c.id === id && c.status !== 'deceased');
    if (v) {
      this.audio.playUiTap();
      useGameStore.getState().setSelection({ kind: 'villager', id: v.id, x: v.x, y: v.y, z: v.z });
      this.focusLocation(v.x, v.z);
    }
  }

  focusLocation(x: number, z: number): void {
    const y = this.engine.world.getSurfaceHeight(x, z);
    this.scene.setFollowVillager(null);
    useGameStore.getState().setFollowingVillagerId(null);
    this.scene.focusVoxelPoint(x, y, z, 2.2);
  }

  resetCamera(): void {
    this.audio.playUiTap();
    this.scene.resetCamera();
    useGameStore.getState().setFollowingVillagerId(null);
  }

  async saveWorld(): Promise<void> {
    this.audio.unlock();
    this.audio.playUiTap();
    const payload = this.engine.exportSave();
    const res = await saveWorldSnapshot(payload);
    if (res.ok) {
      const meta = await getSaveMeta();
      useGameStore.getState().setSaveMeta(meta);
      this.notify(
        'Civilization saved locally',
        `Year ${this.engine.civ.year} (${ERA_DEFS[this.engine.civ.era].shortName}) stored.`
      );
    } else {
      this.notify('Save failed', res.error);
    }
  }

  async loadWorld(): Promise<void> {
    this.audio.unlock();
    this.audio.playUiTap();
    this.stopActiveToolDrag();
    const loaded = await loadWorldSnapshot();
    if (!loaded.ok) {
      this.notify('Load unavailable', loaded.error);
      return;
    }
    const res = this.engine.importSave(loaded.payload);
    if (!res.ok) {
      this.notify('Save incompatible', res.error);
      return;
    }
    this.scene.rebuildWorldVisuals(this.engine);
    this.scene.setFollowVillager(null);
    const store = useGameStore.getState();
    store.setFollowingVillagerId(null);
    store.setSelection(null);
    store.setFamilyTreePersonId(null);
    store.setExtinctionModalDismissed(false);
    store.setJournal(this.engine.journal.getEntries(), false);
    store.setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
    this.notify(
      'Civilization restored',
      `Loaded Year ${this.engine.civ.year} (${ERA_DEFS[this.engine.civ.era].shortName}).`
    );
  }

  startScenario(mode: ScenarioMode = useGameStore.getState().pendingResetMode, seed = this.engine.seed): void {
    this.audio.unlock();
    this.audio.playUiTap();
    this.stopActiveToolDrag();
    this.engine.setPaused(false);
    this.engine.setSpeed(1);
    this.engine.reset(seed, mode);
    this.scene.rebuildWorldVisuals(this.engine);
    this.scene.computeMathematicalFraming(this.engine);
    this.scene.resetCamera();
    const store = useGameStore.getState();
    store.setSelection(null);
    store.setFollowingVillagerId(null);
    store.setFamilyTreePersonId(null);
    store.setExtinctionModalDismissed(false);
    store.setJournal(this.engine.journal.getEntries(), false);
    store.setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
    store.setResetConfirmOpen(false);
    this.notify(
      mode === 'campaign' ? 'The First Ten begun' : 'Classic Village Sandbox reset',
      mode === 'campaign'
        ? 'Ten founders awaken in Year 1 beneath Sleeping Mountain.'
        : '32 villagers restored to Day 1 valley baseline.'
    );
  }

  resetWorld(): void {
    this.startScenario(useGameStore.getState().pendingResetMode, this.engine.seed);
  }

  // --- [DEV] Explicit Scenario Verification Actions ---

  devBottleneckTwoSurvivors(): void {
    this.audio.unlock();
    this.engine.devReduceToTwoSurvivors();
    const store = useGameStore.getState();
    store.setJournal(this.engine.journal.getEntries(), false);
    store.setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
    this.notify('[DEV] Two-Survivor Bottleneck', 'Reduced population to 1 male and 1 female survivor.');
  }

  devJumpToEra(era: EraId): void {
    this.audio.unlock();
    this.engine.devAdvanceToEra(era);
    this.scene.rebuildWorldVisuals(this.engine);
    const store = useGameStore.getState();
    store.setJournal(this.engine.journal.getEntries(), false);
    store.setSummary(this.engine.getSummary(this.scene.currentFps, this.scene.currentFrameTimeMsP95));
    this.notify(`[DEV] Advanced to ${ERA_DEFS[era].name}`, 'Constructed representative era facilities & population.');
  }

  // --- Input Event Binding ---

  private stopActiveToolDrag(): void {
    this.draggingMode = 'none';
    this.lastCarvePt = null;
    this.engine.setRainActive(null);
  }

  private bindInputListeners(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onResize = (): void => {
    this.scene.resize(window.innerWidth, window.innerHeight, this.engine);
  };

  private onWindowBlur = (): void => {
    this.stopActiveToolDrag();
    this.activePointers.clear();
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) {
      this.stopActiveToolDrag();
      this.activePointers.clear();
    } else {
      this.lastFrameTime = performance.now();
    }
  };

  private onPointerLeave = (): void => {
    this.hover.visible = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    this.scene.cancelIntro();
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (useGameStore.getState().worldMenuOpen) {
      useGameStore.getState().setWorldMenuOpen(false);
    }

    if (this.activePointers.size === 2) {
      this.stopActiveToolDrag();
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      this.lastPointerX = (pts[0].x + pts[1].x) * 0.5;
      this.lastPointerY = (pts[0].y + pts[1].y) * 0.5;
      return;
    }

    if (e.button === 2) {
      this.draggingMode = e.shiftKey ? 'pan' : 'orbit';
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }
    if (e.button === 1) {
      this.draggingMode = 'pan';
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }

    if (e.button !== 0) return;

    if (e.pointerType === 'touch' && useGameStore.getState().settings.cameraTouchMode === 'camera') {
      this.draggingMode = 'orbit';
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }

    const state = useGameStore.getState();
    const pick = this.scene.pickWorld(e.clientX, e.clientY, this.engine);
    this.hover = { visible: true, hit: pick.hit, waterHit: pick.waterHit };

    const tool = state.activeTool;

    if (tool === 'inspect') {
      if (pick.villagerId) {
        const v = this.engine.civ.villagers.find((c) => c.id === pick.villagerId);
        if (v) {
          this.audio.playUiTap();
          state.setSelection({ kind: 'villager', id: v.id, x: v.x, y: v.y, z: v.z });
          return;
        }
      }
      if (pick.wildlifeId) {
        const w = this.engine.civ.wildlife.find((c) => c.id === pick.wildlifeId);
        if (w) {
          this.audio.playUiTap();
          state.setSelection({ kind: 'wildlife', id: w.id, x: w.x, y: w.y, z: w.z });
          return;
        }
      }
      if (pick.waterHit && (!pick.hit || pick.waterHit.y >= pick.hit.y)) {
        this.engine.touchWater(pick.waterHit.x, pick.waterHit.z);
        state.setSelection({
          kind: 'terrain',
          x: Math.floor(pick.waterHit.x),
          y: Math.floor(pick.waterHit.y),
          z: Math.floor(pick.waterHit.z),
        });
        return;
      }
      if (pick.hit) {
        const struct = this.engine.civ.structures.find(
          (s) =>
            pick.hit!.x >= s.minX &&
            pick.hit!.x <= s.maxX &&
            pick.hit!.z >= s.minZ &&
            pick.hit!.z <= s.maxZ &&
            pick.hit!.y >= s.minY &&
            pick.hit!.y <= s.maxY
        );
        this.audio.playUiTap();
        if (struct) {
          state.setSelection({
            kind: 'structure',
            id: struct.id,
            x: pick.hit.x,
            y: pick.hit.y,
            z: pick.hit.z,
          });
        } else {
          state.setSelection({
            kind: 'terrain',
            x: pick.hit.x,
            y: pick.hit.y,
            z: pick.hit.z,
          });
        }
      } else {
        state.setSelection(null);
      }
      return;
    }

    if (this.engine.paused) {
      this.notify('Simulation paused', 'Resume time (Space) to shape the world or trigger disasters.');
      return;
    }

    if (this.engine.civ.campaignState === 'intro') {
      this.engine.civ.dismissIntro();
    }

    if (tool === 'volcano') {
      this.triggerVolcanoFromUI();
      return;
    }

    if (!pick.hit && !pick.waterHit) return;
    const pt = pick.hit ?? pick.waterHit!;

    if (tool === 'terraform') {
      this.draggingMode = 'terraform';
      this.lastStrokeTime = performance.now();
      this.engine.triggerTerraform(
        pt.x,
        pt.z,
        state.toolParams.terraformRadius,
        state.toolParams.terraformMode,
        state.toolParams.terraformStrength
      );
    } else if (tool === 'nurture') {
      this.draggingMode = 'nurture';
      this.lastStrokeTime = performance.now();
      this.engine.triggerNurture(pt.x, pt.z, state.toolParams.nurtureRadius);
    } else if (tool === 'impact') {
      const res = this.engine.triggerImpact(
        pt.x,
        pt.y,
        pt.z,
        state.toolParams.impactRadius,
        state.toolParams.impactStrength
      );
      if (res.removedCount === 0 && res.hitBedrock) {
        this.notify('Deep bedrock reached', 'The diorama base anchor resists direct impact.');
      }
    } else if (tool === 'carve') {
      this.draggingMode = 'carve';
      this.lastCarvePt = { x: pt.x, y: pt.y, z: pt.z };
      this.lastStrokeTime = performance.now();
      this.engine.triggerCarve(
        this.lastCarvePt,
        this.lastCarvePt,
        state.toolParams.carveRadius,
        state.toolParams.carveStrength
      );
    } else if (tool === 'rain') {
      this.draggingMode = 'rain';
      this.engine.setRainActive({
        x: pt.x,
        z: pt.z,
        radius: state.toolParams.rainRadius,
      });
    } else if (tool === 'quake') {
      if (this.engine.quakeCooldown > 0) {
        this.notify('Seismic tension recharging', `Ready in ${this.engine.quakeCooldown.toFixed(1)}s.`);
        return;
      }
      this.engine.triggerQuake(
        pt.x,
        pt.z,
        state.toolParams.quakeRadius,
        state.toolParams.quakeIntensity
      );
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      if (this.lastPinchDist > 0) {
        this.scene.zoom((this.lastPinchDist - dist) * 2.2);
      }
      this.scene.orbit(midX - this.lastPointerX, midY - this.lastPointerY);
      this.lastPinchDist = dist;
      this.lastPointerX = midX;
      this.lastPointerY = midY;
      return;
    }

    if (this.draggingMode === 'orbit') {
      this.scene.orbit(e.clientX - this.lastPointerX, e.clientY - this.lastPointerY);
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }

    if (this.draggingMode === 'pan') {
      this.scene.pan(e.clientX - this.lastPointerX, e.clientY - this.lastPointerY);
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }

    if (e.target !== this.canvas && this.draggingMode === 'none') {
      this.hover.visible = false;
      return;
    }

    const pick = this.scene.pickWorld(e.clientX, e.clientY, this.engine);
    this.hover = { visible: true, hit: pick.hit, waterHit: pick.waterHit };

    const state = useGameStore.getState();

    if (this.draggingMode === 'carve' && pick.hit && !this.engine.paused) {
      const now = performance.now();
      if (now - this.lastStrokeTime >= 35) {
        this.lastStrokeTime = now;
        const nextPt = { x: pick.hit.x, y: pick.hit.y, z: pick.hit.z };
        const fromPt = this.lastCarvePt ?? nextPt;
        this.engine.triggerCarve(
          fromPt,
          nextPt,
          state.toolParams.carveRadius,
          state.toolParams.carveStrength
        );
        this.lastCarvePt = nextPt;
      }
    } else if (this.draggingMode === 'terraform' && pick.hit && !this.engine.paused) {
      const now = performance.now();
      if (now - this.lastStrokeTime >= 130) {
        this.lastStrokeTime = now;
        this.engine.triggerTerraform(
          pick.hit.x,
          pick.hit.z,
          state.toolParams.terraformRadius,
          state.toolParams.terraformMode,
          state.toolParams.terraformStrength
        );
      }
    } else if (this.draggingMode === 'nurture' && pick.hit && !this.engine.paused) {
      const now = performance.now();
      if (now - this.lastStrokeTime >= 130) {
        this.lastStrokeTime = now;
        this.engine.triggerNurture(pick.hit.x, pick.hit.z, state.toolParams.nurtureRadius);
      }
    } else if (this.draggingMode === 'rain' && (pick.hit || pick.waterHit) && !this.engine.paused) {
      const pt = pick.hit ?? pick.waterHit!;
      this.engine.setRainActive({
        x: pt.x,
        z: pt.z,
        radius: state.toolParams.rainRadius,
      });
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) this.lastPinchDist = 0;
    this.stopActiveToolDrag();
  };

  private onPointerCancel = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    this.stopActiveToolDrag();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.scene.zoom(e.deltaY, e.clientX, e.clientY);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const state = useGameStore.getState();

    if (e.code === 'Space') {
      e.preventDefault();
      this.togglePause();
      return;
    }

    if (e.key === 'Escape') {
      if (state.familyTreePersonId) {
        state.setFamilyTreePersonId(null);
      } else if (state.resetConfirmOpen) {
        state.setResetConfirmOpen(false);
      } else if (state.progressionOpen) {
        state.setProgressionOpen(false);
      } else if (state.demographicsOpen) {
        state.setDemographicsOpen(false);
      } else if (state.settingsOpen) {
        state.setSettingsOpen(false);
      } else if (state.journalOpen) {
        state.setJournalOpen(false);
      } else if (state.worldMenuOpen) {
        state.setWorldMenuOpen(false);
      } else if (state.observationMode) {
        state.setObservationMode(false);
      } else if (state.followingVillagerId) {
        this.followVillager(null);
      } else if (state.selection) {
        state.setSelection(null);
      }
      return;
    }

    if (e.key === 't' || e.key === 'T') {
      state.setProgressionOpen(!state.progressionOpen);
      return;
    }

    if (e.key === 'p' || e.key === 'P') {
      state.setDemographicsOpen(!state.demographicsOpen);
      return;
    }

    if (e.key === 'j' || e.key === 'J') {
      state.setJournalOpen(!state.journalOpen);
      return;
    }

    if (e.key === 'h' || e.key === 'H') {
      state.setObservationMode(!state.observationMode);
      return;
    }

    if (e.key === 'r' || e.key === 'R') {
      this.resetCamera();
      return;
    }

    if (e.key === 'd' || e.key === 'D') {
      state.updateSettings({ debugOverlay: !state.settings.debugOverlay });
      return;
    }

    const mapped = TOOL_HOTKEYS[e.key];
    if (mapped) {
      this.audio.unlock();
      this.audio.playUiTap();
      state.setActiveTool(mapped);
    }
  };

  dispose(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    if (this.toastTimeout !== null) window.clearTimeout(this.toastTimeout);
    this.unsubStore();

    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    this.audio.dispose();
    this.scene.dispose();
  }
}
