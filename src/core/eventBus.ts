import type { EraId, JournalCause, ScenarioMode, VolcanoPhase } from './types';

export interface SimEventMap {
  terrain_changed: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number; cause: JournalCause };
  impact_triggered: { x: number; y: number; z: number; radius: number; materialId: number; removedCount: number };
  carve_triggered: { x: number; y: number; z: number; materialId: number; removedCount: number };
  terraform_triggered: { x: number; y: number; z: number; mode: 'raise' | 'lower'; changedCount: number };
  nurture_triggered: { x: number; y: number; z: number; sproutedCount: number };
  debris_settled: { x: number; y: number; z: number; materialId: number };
  water_ripple: { x: number; y: number; z: number; strength: number };
  water_lava_steam: { x: number; y: number; z: number };
  lava_cooled: { x: number; y: number; z: number; count: number };
  volcano_phase_changed: { from: VolcanoPhase; to: VolcanoPhase; intensity: number };
  quake_triggered: { x: number; z: number; radius: number; intensity: number; collapsed: number };
  rain_active: { x: number; z: number; radius: number; active: boolean };
  structure_damaged: { structureId: string; name: string; kind: string; state: string; x: number; z: number };
  shelter_built: { structureId: string; name: string; kind: string; x: number; z: number; isLandmark?: boolean; era?: EraId; year?: number };
  camp_established: { structureId: string; x: number; z: number };
  settlement_relocated: { x: number; z: number; year?: number };
  settlement_abandoned: { tick?: number; year?: number; era?: EraId; peakPopulation?: number };
  villager_lost: {
    id: string;
    name: string;
    cause: string;
    age?: number;
    isFounder?: boolean;
    deathsTotal?: number;
    livingRemaining?: number;
    year?: number;
    x?: number;
    z?: number;
  };
  first_household: { names: string; year: number; x: number; z: number };
  child_born: {
    childId: string;
    name: string;
    motherName: string;
    fatherName: string;
    generation: number;
    birthsTotal: number;
    wasBottleneck: boolean;
    year: number;
    x: number;
    z: number;
  };
  tech_discovered: { techId: string; name: string; era: EraId; year: number; description: string };
  era_advanced: { era: EraId; eraName: string; roman: string; year: number; population: number };
  population_milestone: { population: number; year: number; era: EraId };
  campaign_victory: {
    year: number;
    population: number;
    generations: number;
    discoveredCount: number;
    devAssisted: boolean;
  };
  autonomous_event: {
    kind: string;
    title: string;
    detail: string;
    isDisaster: boolean;
    x?: number;
    z?: number;
  };
  auto_slow_triggered: { reason: string; previousSpeed: number; newSpeed: number };
  river_diverted: { x: number; z: number };
  world_reset: { seed: number; mode?: ScenarioMode };
  world_loaded: { tick: number };
}

type Listener<K extends keyof SimEventMap> = (payload: SimEventMap[K]) => void;

export class EventBus {
  private listeners = new Map<keyof SimEventMap, Set<Listener<never>>>();

  on<K extends keyof SimEventMap>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as Listener<never>);
    return () => {
      set?.delete(fn as Listener<never>);
    };
  }

  emit<K extends keyof SimEventMap>(event: K, payload: SimEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      (fn as Listener<K>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
