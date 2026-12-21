import type { SeededRNG } from '@/core/rng';
import type {
  ConstructionProject,
  StructureData,
  UtilityScoreEntry,
  VillageStocks,
  VillagerActivity,
  VillagerData,
} from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import { MaterialId } from '@/world/materials';
import { VoxelWorld } from '@/world/VoxelWorld';
import type { NavGrid, NavPoint } from './navigation';

export interface UtilityContext {
  tick: number;
  isNight: boolean;
  world: VoxelWorld;
  fluids: FluidHeatSystem;
  nav: NavGrid;
  structures: StructureData[];
  projects: ConstructionProject[];
  stocks: VillageStocks;
  villageCenter: { x: number; z: number };
  villagers: VillagerData[];
  reservedResources: Map<string, string>;
  shelterOccupancy: Map<string, number>;
  rng: SeededRNG;
}

export interface PlannedAction {
  activity: VillagerActivity;
  score: number;
  reason: string;
  goalLabel: string;
  destinationLabel: string;
  targetX: number;
  targetZ: number;
  targetStructureId: string | null;
  targetProjectId: string | null;
  reservedResourceKey: string | null;
  path: NavPoint[];
  pathStatus: VillagerData['pathStatus'];
  duration: number;
  candidatePoints: Array<{ x: number; z: number; accepted: boolean }>;
}

/** Utility weighting table (documented & configurable) */
export const UTILITY_WEIGHTS = {
  evacuateBase: 1.0,
  thirstUrgency: 0.96,
  hungerUrgency: 0.92,
  energyUrgency: 0.80,
  nightRestBonus: 0.34,
  deliverCarried: 0.78,
  buildProject: 0.68,
  repairDamaged: 0.64,
  salvageRubble: 0.56,
  farmingBase: 0.52,
  gatherWoodBase: 0.50,
  gatherStoneBase: 0.44,
  regroupBase: 0.36,
  exploreBase: 0.32,
  socializeBase: 0.28,
  commitmentBonus: 0.14,
} as const;

export function isTargetFailedRecently(v: VillagerData, key: string, tick: number, navRevision: number): boolean {
  for (let i = v.failedTargets.length - 1; i >= 0; i--) {
    const f = v.failedTargets[i];
    if (tick >= f.untilTick || f.navRevision !== navRevision) {
      v.failedTargets.splice(i, 1);
      continue;
    }
    if (f.key === key) return true;
  }
  return false;
}

export function rememberFailedTarget(
  v: VillagerData,
  key: string,
  x: number,
  z: number,
  tick: number,
  navRevision: number,
  cooldownTicks = 180
): void {
  const existing = v.failedTargets.find((f) => f.key === key);
  if (existing) {
    existing.untilTick = tick + cooldownTicks;
    existing.navRevision = navRevision;
  } else {
    v.failedTargets.push({ key, x, z, untilTick: tick + cooldownTicks, navRevision });
    if (v.failedTargets.length > 14) {
      v.failedTargets.shift();
    }
  }
}

/**
 * Hard safety override check independent of ordinary utility weights.
 * Immediately interrupts farming, building, gathering, resting, or unsafe routes.
 */
export function needsEmergencyInterrupt(
  v: VillagerData,
  fluids: FluidHeatSystem,
  nav: NavGrid
): { triggered: boolean; reason: string } {
  const localLava = fluids.getLavaAt(v.x, v.z);
  const localHeat = fluids.getHeatAt(v.x, v.z);
  const navHaz = nav.getHazardAt(v.x, v.z);

  if (localLava > 0.03) {
    return { triggered: true, reason: 'Molten lava encroaching nearby' };
  }
  if (localHeat > 0.32) {
    return { triggered: true, reason: 'Dangerous ground heat detected' };
  }
  if (navHaz > 0.42) {
    return { triggered: true, reason: 'Hazardous terrain conditions' };
  }
  if (v.fear >= 44) {
    return { triggered: true, reason: 'High alarm from nearby disaster' };
  }

  // Even while evacuating, monitor upcoming waypoints for newly spreading lava/danger!
  if (v.path.length > 0 && v.pathIndex < v.path.length) {
    const lookahead = Math.min(v.path.length, v.pathIndex + 4);
    for (let i = v.pathIndex; i < lookahead; i++) {
      const wp = v.path[i];
      if (!nav.isWalkableVoxel(wp.x, wp.z) || nav.getHazardAt(wp.x, wp.z) > 0.48) {
        return { triggered: true, reason: 'Planned route became unsafe or blocked' };
      }
    }
  }

  return { triggered: false, reason: '' };
}

/**
 * Plans an emergency evacuation route using multi-candidate reachable safe sites.
 */
export function planEvacuationAction(
  v: VillagerData,
  ctx: UtilityContext,
  reason: string
): PlannedAction {
  const candidates = ctx.nav.findSafeSiteCandidates(v.x, v.z, false, 4, true);
  const debugPts: Array<{ x: number; z: number; accepted: boolean }> = [];

  let bestAction: PlannedAction | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const key = `evac:${Math.round(cand.x / 4)}:${Math.round(cand.z / 4)}`;
    if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) {
      debugPts.push({ x: cand.x, z: cand.z, accepted: false });
      continue;
    }

    const res = ctx.nav.findPath(v.x, v.z, cand.x, cand.z, {
      avoidHazard: true,
      caution: v.caution,
      urgent: true,
    });
    if (res.status === 'success' && res.path.length > 0) {
      debugPts.push({ x: cand.x, z: cand.z, accepted: true });
      const routeScore = cand.score - res.cost * 0.45 - res.hazardExposure * 35;
      if (routeScore > bestScore) {
        bestScore = routeScore;
        bestAction = {
          activity: 'evacuating',
          score: 1.0,
          reason,
          goalLabel: 'Evacuating to higher safe ground',
          destinationLabel: `Highland refuge (${Math.round(cand.x)}, ${Math.round(cand.z)})`,
          targetX: cand.x,
          targetZ: cand.z,
          targetStructureId: null,
          targetProjectId: null,
          reservedResourceKey: null,
          path: res.path,
          pathStatus: 'success',
          duration: 3.2,
          candidatePoints: debugPts,
        };
      }
      // Accept immediately once we have a clean low-hazard evacuation route
      if (res.hazardExposure < 1.5 || debugPts.filter((p) => p.accepted).length >= 2) break;
    } else {
      debugPts.push({ x: cand.x, z: cand.z, accepted: false });
      if (res.status === 'unreachable') {
        rememberFailedTarget(v, key, cand.x, cand.z, ctx.tick, ctx.nav.navRevision, 120);
      }
    }
  }

  if (bestAction) {
    return bestAction;
  }

  // Try a short-range local reposition away from immediate hazard if long escape is cut off
  const dirs = [
    [6, 0],
    [-6, 0],
    [0, 6],
    [0, -6],
    [5, 5],
    [-5, 5],
    [5, -5],
    [-5, -5],
  ];
  let bestLocal: { x: number; z: number; haz: number } | null = null;
  for (const [dx, dz] of dirs) {
    const tx = Math.max(4, Math.min(ctx.world.sizeX - 5, v.x + dx));
    const tz = Math.max(4, Math.min(ctx.world.sizeZ - 5, v.z + dz));
    if (!ctx.nav.isWalkableVoxel(tx, tz)) continue;
    if (!ctx.nav.areVoxelsConnected(v.x, v.z, tx, tz)) continue;
    const h = ctx.nav.getHazardAt(tx, tz);
    if (!bestLocal || h < bestLocal.haz) {
      bestLocal = { x: tx, z: tz, haz: h };
    }
  }

  if (bestLocal && bestLocal.haz < ctx.nav.getHazardAt(v.x, v.z) - 0.04) {
    const res = ctx.nav.findPath(v.x, v.z, bestLocal.x, bestLocal.z, { avoidHazard: false, urgent: true });
    if (res.status === 'success' && res.path.length > 0) {
      return {
        activity: 'evacuating',
        score: 0.98,
        reason: `${reason} — seeking nearest safer foothold`,
        goalLabel: 'Retreating from immediate hazard',
        destinationLabel: `Nearby ground (${Math.round(bestLocal.x)}, ${Math.round(bestLocal.z)})`,
        targetX: bestLocal.x,
        targetZ: bestLocal.z,
        targetStructureId: null,
        targetProjectId: null,
        reservedResourceKey: null,
        path: res.path,
        pathStatus: 'success',
        duration: 0.9,
        candidatePoints: debugPts,
      };
    }
  }

  // Honestly represent trapped / no-route state — NEVER teleport!
  return {
    activity: 'trapped',
    score: 0.95,
    reason: 'No reachable escape route found',
    goalLabel: 'Trapped — no viable route to safety',
    destinationLabel: 'Stranded',
    targetX: v.x,
    targetZ: v.z,
    targetStructureId: null,
    targetProjectId: null,
    reservedResourceKey: null,
    path: [],
    pathStatus: 'unreachable',
    duration: 1.5,
    candidatePoints: debugPts,
  };
}

/**
 * Evaluates all eligible actions via normalized utility curves + personality/role weights
 * + real multi-candidate reachability checks, returning the best feasible PlannedAction
 * and full ranked scores for inspector/debug observability.
 */
export function evaluateUtilityDecision(
  v: VillagerData,
  ctx: UtilityContext
): { chosen: PlannedAction; ranked: UtilityScoreEntry[] } {
  const scores: UtilityScoreEntry[] = [];
  const addScore = (action: VillagerActivity, score: number, reason: string) => {
    const clamped = Math.max(0, Math.min(1.2, score));
    const commitBoost =
      v.activity === action && ctx.tick < v.commitmentUntilTick ? UTILITY_WEIGHTS.commitmentBonus : 0;
    const jitter = (ctx.rng.next() - 0.5) * 0.04;
    scores.push({ action, score: Math.max(0, clamped + commitBoost + jitter), reason });
  };

  // 1. Personal survival needs (smooth convex urgency curves)
  if (v.thirst > 38) {
    const t = Math.max(0, (v.thirst - 35) / 65);
    addScore(
      'seeking_water',
      UTILITY_WEIGHTS.thirstUrgency * Math.pow(t, 1.35),
      v.thirst > 70 ? 'Urgent thirst' : 'Needs fresh water'
    );
  }

  if (v.hunger > 38) {
    const t = Math.max(0, (v.hunger - 35) / 65);
    addScore(
      'eating',
      UTILITY_WEIGHTS.hungerUrgency * Math.pow(t, 1.35) * (ctx.stocks.food >= 1 ? 1.0 : 0.55),
      v.hunger > 70 ? 'Severe hunger' : 'Hungry — seeking meal'
    );
  }

  const fatigueCurve = Math.pow(Math.max(0, (70 - v.energy) / 70), 1.4);
  const restScore =
    UTILITY_WEIGHTS.energyUrgency * fatigueCurve + (ctx.isNight ? UTILITY_WEIGHTS.nightRestBonus : 0);
  if (restScore > 0.22) {
    addScore('resting', restScore, ctx.isNight ? 'Nightfall — returning to shelter' : 'Low energy — needs rest');
  }

  // 2. Deliver already-carried materials
  if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
    addScore('delivering', UTILITY_WEIGHTS.deliverCarried + v.diligence * 0.1, `Carrying ${v.carryingAmount} ${v.carryingKind}`);
  }

  // 3. Community recovery: active construction projects & damaged buildings/bridges
  const activeProjects = ctx.projects.filter((p) => p.active);
  const availableWood = Math.max(0, ctx.stocks.wood - ctx.stocks.reservedWood);
  const availableStone = Math.max(0, ctx.stocks.stone - ctx.stocks.reservedStone);

  if (activeProjects.length > 0) {
    const roleMul = v.role === 'builder' ? 1.24 : 0.94;
    const hasMats =
      v.carryingKind === 'wood' ||
      v.carryingKind === 'stone' ||
      availableWood >= 2 ||
      availableStone >= 2 ||
      activeProjects.some((p) => p.woodDelivered >= p.woodRequired);
    if (hasMats) {
      addScore(
        'building',
        UTILITY_WEIGHTS.buildProject * roleMul * (0.85 + v.diligence * 0.25),
        'Community shelter construction needed'
      );
    }
  }

  const damagedNonFarms = ctx.structures.filter((s) => s.state === 'damaged' && s.kind !== 'farm');
  if (damagedNonFarms.length > 0 && availableWood >= 2) {
    const roleMul = v.role === 'builder' ? 1.2 : 0.88;
    addScore(
      'repairing',
      UTILITY_WEIGHTS.repairDamaged * roleMul * (0.85 + v.diligence * 0.25),
      'Damaged village structure needs repair'
    );
  }

  // 4. Productive gathering, salvaging & farming
  const needWood = ctx.stocks.wood < 42 || activeProjects.length > 0 || damagedNonFarms.length > 0;
  const needFood = ctx.stocks.food < 75;

  if (needWood) {
    const roleMul = v.role === 'forager' ? 1.18 : v.role === 'builder' ? 1.08 : 0.85;
    addScore(
      'salvaging',
      UTILITY_WEIGHTS.salvageRubble * roleMul * (0.85 + v.diligence * 0.2),
      'Clear rubble & salvage materials'
    );
    addScore(
      'gathering_wood',
      UTILITY_WEIGHTS.gatherWoodBase * roleMul * (0.85 + v.diligence * 0.25),
      'Replenish community timber'
    );
  }

  const intactFarms = ctx.structures.filter((s) => s.kind === 'farm' && s.state === 'intact');
  if (intactFarms.length > 0 && needFood) {
    const roleMul = v.role === 'farmer' ? 1.28 : 0.82;
    const urgencyMul = ctx.stocks.food < 25 ? 1.32 : 1.0;
    addScore(
      'farming',
      UTILITY_WEIGHTS.farmingBase * roleMul * urgencyMul * (0.85 + v.diligence * 0.2),
      ctx.stocks.food < 25 ? 'Low village food reserves' : 'Tending cultivated fields'
    );
  }

  // 5. Scouting / Exploration / Socializing / Regrouping
  const exploreWeight = UTILITY_WEIGHTS.exploreBase * (v.role === 'scout' ? 1.45 : 0.7) * (0.6 + v.curiosity * 0.7);
  addScore('exploring', exploreWeight, v.role === 'scout' ? 'Scouting reachable terrain & resources' : 'Exploring valley');

  const socialWeight = UTILITY_WEIGHTS.socializeBase * (0.65 + v.sociability * 0.7);
  addScore('socializing', socialWeight, 'Visiting nearby villagers');

  if (v.fear > 14 && v.fear < 44) {
    addScore('regrouping', UTILITY_WEIGHTS.regroupBase + v.sociability * 0.22 + v.caution * 0.18, 'Regrouping with community');
  }

  // Sort highest utility first
  scores.sort((a, b) => b.score - a.score);

  // Try actions in ranked order until one resolves a genuinely reachable & valid destination!
  for (const entry of scores) {
    const plan = resolveActionTarget(v, entry, ctx);
    if (plan) {
      return { chosen: plan, ranked: scores.slice(0, 6) };
    }
  }

  // Fallback wait & reassess if every candidate action is currently blocked
  return {
    chosen: {
      activity: 'idle',
      score: 0.1,
      reason: 'No reachable task targets currently available',
      goalLabel: 'Waiting and assessing surroundings',
      destinationLabel: 'In place',
      targetX: v.x,
      targetZ: v.z,
      targetStructureId: null,
      targetProjectId: null,
      reservedResourceKey: null,
      path: [],
      pathStatus: 'none',
      duration: 1.8,
      candidatePoints: [],
    },
    ranked: scores.slice(0, 6),
  };
}

/**
 * Resolves a concrete, reachable destination for the candidate action using multi-candidate
 * evaluation and failure memory. Returns null if no candidate is currently reachable.
 */
function resolveActionTarget(
  v: VillagerData,
  entry: UtilityScoreEntry,
  ctx: UtilityContext
): PlannedAction | null {
  const debugPts: Array<{ x: number; z: number; accepted: boolean }> = [];

  switch (entry.action) {
    case 'seeking_water': {
      const candidates = ctx.nav.findWaterCandidates(v.x, v.z, 6);
      for (const c of candidates) {
        const key = `water:${Math.round(c.x / 3)}:${Math.round(c.z / 3)}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) {
          debugPts.push({ x: c.x, z: c.z, accepted: false });
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, c.x, c.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          debugPts.push({ x: c.x, z: c.z, accepted: true });
          return {
            activity: 'seeking_water',
            score: entry.score,
            reason: entry.reason,
            goalLabel: 'Walking to fresh water to drink',
            destinationLabel: `Water's edge (${Math.round(c.x)}, ${Math.round(c.z)})`,
            targetX: c.x,
            targetZ: c.z,
            targetStructureId: null,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 2.2,
            candidatePoints: debugPts,
          };
        }
        debugPts.push({ x: c.x, z: c.z, accepted: false });
        if (res.status === 'unreachable') {
          rememberFailedTarget(v, key, c.x, c.z, ctx.tick, ctx.nav.navRevision);
        }
      }
      return null;
    }

    case 'eating': {
      // Candidate food locations: intact storehouses, camps, or fallback direct farm harvest
      const foodTargets: Array<{ id: string; name: string; x: number; z: number; isFarm: boolean }> = [];
      if (ctx.stocks.food >= 1) {
        for (const s of ctx.structures) {
          if ((s.kind === 'storehouse' || s.kind === 'camp' || s.kind === 'barn') && s.state !== 'ruined') {
            foodTargets.push({ id: s.id, name: s.name, x: s.centerX, z: s.centerZ, isFarm: false });
          }
        }
      }
      if (foodTargets.length === 0) {
        for (const s of ctx.structures) {
          if (s.kind === 'farm' && s.state === 'intact') {
            foodTargets.push({ id: s.id, name: s.name, x: s.centerX, z: s.centerZ, isFarm: true });
          }
        }
      }

      foodTargets.sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      for (const t of foodTargets) {
        const key = `food:${t.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, t.x, t.z)) {
          rememberFailedTarget(v, key, t.x, t.z, ctx.tick, ctx.nav.navRevision);
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, t.x, t.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: t.isFarm ? 'farming' : 'eating',
            score: entry.score,
            reason: entry.reason,
            goalLabel: t.isFarm ? `Foraging crops at ${t.name}` : `Sharing a meal at ${t.name}`,
            destinationLabel: t.name,
            targetX: t.x,
            targetZ: t.z,
            targetStructureId: t.id,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: t.isFarm ? 3.2 : 2.2,
            candidatePoints: [{ x: t.x, z: t.z, accepted: true }],
          };
        }
        rememberFailedTarget(v, key, t.x, t.z, ctx.tick, ctx.nav.navRevision);
      }
      return null;
    }

    case 'resting': {
      // Evaluate multiple shelters: prefer assigned home, check occupancy & reachability
      const shelters = ctx.structures
        .filter((s) => s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged'))
        .filter((s) => ctx.nav.getHazardAt(s.centerX, s.centerZ) < 0.25)
        .sort((a, b) => {
          const homeA = a.id === v.homeId ? -40 : 0;
          const homeB = b.id === v.homeId ? -40 : 0;
          const occA = (ctx.shelterOccupancy.get(a.id) ?? 0) >= a.shelterCapacity ? 45 : 0;
          const occB = (ctx.shelterOccupancy.get(b.id) ?? 0) >= b.shelterCapacity ? 45 : 0;
          const dA = Math.hypot(a.centerX - v.x, a.centerZ - v.z) + homeA + occA;
          const dB = Math.hypot(b.centerX - v.x, b.centerZ - v.z) + homeB + occB;
          return dA - dB;
        });

      for (const s of shelters.slice(0, 5)) {
        const key = `shelter:${s.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, s.centerX, s.centerZ)) {
          rememberFailedTarget(v, key, s.centerX, s.centerZ, ctx.tick, ctx.nav.navRevision);
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, s.centerX, s.centerZ, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: 'resting',
            score: entry.score,
            reason: entry.reason,
            goalLabel: `Resting at ${s.name}`,
            destinationLabel: s.name,
            targetX: s.centerX,
            targetZ: s.centerZ,
            targetStructureId: s.id,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 5.5,
            candidatePoints: [{ x: s.centerX, z: s.centerZ, accepted: true }],
          };
        }
        rememberFailedTarget(v, key, s.centerX, s.centerZ, ctx.tick, ctx.nav.navRevision);
      }
      return null;
    }

    case 'delivering': {
      // Deliver carried wood/stone to an active project first if reachable, else nearest storehouse
      if (v.carryingKind === 'wood' || v.carryingKind === 'stone') {
        const projTargets = ctx.projects
          .filter((p) => p.active && (v.carryingKind === 'wood' ? p.woodDelivered < p.woodRequired : p.stoneDelivered < p.stoneRequired))
          .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));

        for (const p of projTargets) {
          const res = ctx.nav.findPath(v.x, v.z, p.x, p.z, { avoidHazard: true, caution: v.caution });
          if (res.status === 'success') {
            return {
              activity: 'building',
              score: entry.score,
              reason: `Delivering ${v.carryingKind} directly to ${p.name}`,
              goalLabel: `Hauling ${v.carryingKind} to ${p.name}`,
              destinationLabel: p.name,
              targetX: p.x,
              targetZ: p.z,
              targetStructureId: p.structureId,
              targetProjectId: p.id,
              reservedResourceKey: null,
              path: res.path,
              pathStatus: 'success',
              duration: 2.6,
              candidatePoints: [{ x: p.x, z: p.z, accepted: true }],
            };
          }
        }
      }

      const stores = ctx.structures
        .filter((s) => (s.kind === 'storehouse' || s.kind === 'barn' || s.kind === 'camp') && s.state !== 'ruined')
        .sort((a, b) => Math.hypot(a.centerX - v.x, a.centerZ - v.z) - Math.hypot(b.centerX - v.x, b.centerZ - v.z));

      for (const st of stores) {
        const res = ctx.nav.findPath(v.x, v.z, st.centerX, st.centerZ, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: 'delivering',
            score: entry.score,
            reason: entry.reason,
            goalLabel: `Depositing ${v.carryingKind} at ${st.name}`,
            destinationLabel: st.name,
            targetX: st.centerX,
            targetZ: st.centerZ,
            targetStructureId: st.id,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 1.0,
            candidatePoints: [{ x: st.centerX, z: st.centerZ, accepted: true }],
          };
        }
      }
      return null;
    }

    case 'building': {
      const projects = ctx.projects
        .filter((p) => p.active && ctx.fluids.getHeatAt(p.x, p.z) < 0.25)
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      for (const p of projects) {
        const key = `proj:${p.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, p.x, p.z)) {
          rememberFailedTarget(v, key, p.x, p.z, ctx.tick, ctx.nav.navRevision);
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, p.x, p.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: 'building',
            score: entry.score,
            reason: entry.reason,
            goalLabel: `Constructing ${p.name}`,
            destinationLabel: p.name,
            targetX: p.x,
            targetZ: p.z,
            targetStructureId: p.structureId,
            targetProjectId: p.id,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 3.4,
            candidatePoints: [{ x: p.x, z: p.z, accepted: true }],
          };
        }
        rememberFailedTarget(v, key, p.x, p.z, ctx.tick, ctx.nav.navRevision);
      }
      return null;
    }

    case 'repairing': {
      const damaged = ctx.structures
        .filter((s) => s.state === 'damaged' && s.kind !== 'farm' && ctx.fluids.getHeatAt(s.centerX, s.centerZ) < 0.25)
        .sort((a, b) => {
          // Prioritize bridges & shelters
          const pA = a.kind === 'bridge' ? -25 : a.shelterCapacity > 0 ? -15 : 0;
          const pB = b.kind === 'bridge' ? -25 : b.shelterCapacity > 0 ? -15 : 0;
          return Math.hypot(a.centerX - v.x, a.centerZ - v.z) + pA - (Math.hypot(b.centerX - v.x, b.centerZ - v.z) + pB);
        });

      for (const s of damaged) {
        const key = `repair:${s.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, s.centerX, s.centerZ)) {
          rememberFailedTarget(v, key, s.centerX, s.centerZ, ctx.tick, ctx.nav.navRevision);
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, s.centerX, s.centerZ, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: 'repairing',
            score: entry.score,
            reason: entry.reason,
            goalLabel: `Repairing ${s.name}`,
            destinationLabel: s.name,
            targetX: s.centerX,
            targetZ: s.centerZ,
            targetStructureId: s.id,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 3.4,
            candidatePoints: [{ x: s.centerX, z: s.centerZ, accepted: true }],
          };
        }
        rememberFailedTarget(v, key, s.centerX, s.centerZ, ctx.tick, ctx.nav.navRevision);
      }
      return null;
    }

    case 'farming': {
      const farms = ctx.structures
        .filter((s) => s.kind === 'farm' && s.state === 'intact' && ctx.fluids.getHeatAt(s.centerX, s.centerZ) < 0.22)
        .sort((a, b) => Math.hypot(a.centerX - v.x, a.centerZ - v.z) - Math.hypot(b.centerX - v.x, b.centerZ - v.z));

      for (const f of farms) {
        const key = `farm:${f.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, f.centerX, f.centerZ)) {
          rememberFailedTarget(v, key, f.centerX, f.centerZ, ctx.tick, ctx.nav.navRevision);
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, f.centerX, f.centerZ, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: 'farming',
            score: entry.score,
            reason: entry.reason,
            goalLabel: `Tending crops at ${f.name}`,
            destinationLabel: f.name,
            targetX: f.centerX,
            targetZ: f.centerZ,
            targetStructureId: f.id,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 3.6,
            candidatePoints: [{ x: f.centerX, z: f.centerZ, accepted: true }],
          };
        }
        rememberFailedTarget(v, key, f.centerX, f.centerZ, ctx.tick, ctx.nav.navRevision);
      }
      return null;
    }

    case 'salvaging':
    case 'gathering_wood': {
      const isSalvage = entry.action === 'salvaging';
      const candidates = findResourceCandidates(ctx.world, ctx.nav, v.x, v.z, isSalvage ? 'rubble' : 'wood', 6);
      for (const c of candidates) {
        const resKey = `${isSalvage ? 'rub' : 'wood'}:${c.x}:${c.z}`;
        if (ctx.reservedResources.has(resKey) && ctx.reservedResources.get(resKey) !== v.id) continue;
        if (isTargetFailedRecently(v, resKey, ctx.tick, ctx.nav.navRevision)) {
          debugPts.push({ x: c.x, z: c.z, accepted: false });
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, c.x, c.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          debugPts.push({ x: c.x, z: c.z, accepted: true });
          return {
            activity: entry.action,
            score: entry.score,
            reason: entry.reason,
            goalLabel: isSalvage ? 'Salvaging usable stone & timber from rubble' : 'Gathering timber at forest edge',
            destinationLabel: isSalvage
              ? `Rubble pile (${c.x}, ${c.z})`
              : `Timber grove (${c.x}, ${c.z})`,
            targetX: c.x,
            targetZ: c.z,
            targetStructureId: null,
            targetProjectId: null,
            reservedResourceKey: resKey,
            path: res.path,
            pathStatus: 'success',
            duration: 3.1,
            candidatePoints: debugPts,
          };
        }
        debugPts.push({ x: c.x, z: c.z, accepted: false });
        rememberFailedTarget(v, resKey, c.x, c.z, ctx.tick, ctx.nav.navRevision);
      }
      return null;
    }

    case 'regrouping':
    case 'socializing': {
      // Pick a safe living neighbor in the same connected region
      const peers = ctx.villagers
        .filter((o) => o.id !== v.id && o.status === 'alive' && o.fear < 45 && ctx.nav.areVoxelsConnected(v.x, v.z, o.x, o.z))
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      if (peers.length > 0) {
        const peer = peers[Math.min(peers.length - 1, Math.floor(ctx.rng.next() * Math.min(4, peers.length)))];
        const res = ctx.nav.findPath(v.x, v.z, peer.x, peer.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: entry.action,
            score: entry.score,
            reason: entry.reason,
            goalLabel: entry.action === 'regrouping' ? `Regrouping with ${peer.name}` : `Chatting with ${peer.name}`,
            destinationLabel: `Near ${peer.name}`,
            targetX: peer.x,
            targetZ: peer.z,
            targetStructureId: null,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 2.6,
            candidatePoints: [{ x: peer.x, z: peer.z, accepted: true }],
          };
        }
      }
      return null;
    }

    case 'exploring': {
      // Scouts survey wider territory; others stroll near village lanes
      const radius = v.role === 'scout' ? 38 : 16;
      for (let attempt = 0; attempt < 4; attempt++) {
        const angle = ctx.rng.range(0, Math.PI * 2);
        const dist = ctx.rng.range(8, radius);
        const tx = Math.max(6, Math.min(ctx.world.sizeX - 7, ctx.villageCenter.x + Math.cos(angle) * dist));
        const tz = Math.max(6, Math.min(ctx.world.sizeZ - 7, ctx.villageCenter.z + Math.sin(angle) * dist));
        if (!ctx.nav.isWalkableVoxel(tx, tz) || ctx.nav.getHazardAt(tx, tz) > 0.15) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, tx, tz)) continue;
        const res = ctx.nav.findPath(v.x, v.z, tx, tz, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            activity: 'exploring',
            score: entry.score,
            reason: entry.reason,
            goalLabel: v.role === 'scout' ? 'Scouting trails & outer hills' : 'Strolling through the meadow',
            destinationLabel: `Trail (${Math.round(tx)}, ${Math.round(tz)})`,
            targetX: tx,
            targetZ: tz,
            targetStructureId: null,
            targetProjectId: null,
            reservedResourceKey: null,
            path: res.path,
            pathStatus: 'success',
            duration: 2.0,
            candidatePoints: [{ x: tx, z: tz, accepted: true }],
          };
        }
      }
      return null;
    }

    default:
      return null;
  }
}

/**
 * Multi-candidate reachable resource search (timber or salvageable rubble)
 * filtered by connected component so unreachable islands/cliffs are skipped cleanly.
 */
export function findResourceCandidates(
  world: VoxelWorld,
  nav: NavGrid,
  fromX: number,
  fromZ: number,
  kind: 'wood' | 'rubble',
  maxCount = 6
): Array<{ x: number; z: number }> {
  const startRegion = nav.getRegionAtVoxel(fromX, fromZ);
  const searchRange = 72;
  const step = 4;
  const minX = Math.max(4, Math.floor(fromX - searchRange));
  const maxX = Math.min(world.sizeX - 5, Math.ceil(fromX + searchRange));
  const minZ = Math.max(4, Math.floor(fromZ - searchRange));
  const maxZ = Math.min(world.sizeZ - 5, Math.ceil(fromZ + searchRange));

  const found: Array<{ x: number; z: number; dist: number }> = [];

  for (let z = minZ; z <= maxZ; z += step) {
    for (let x = minX; x <= maxX; x += step) {
      if (nav.getHazardAt(x, z) > 0.22) continue;
      if (startRegion !== 0 && nav.getRegionAtVoxel(x, z) !== startRegion) continue;
      const topY = world.heightMap[z * world.sizeX + x];
      if (topY <= 4) continue;
      const m = world.getFast(x, topY - 1, z);
      const match =
        kind === 'wood'
          ? m === MaterialId.FOLIAGE || m === MaterialId.WOOD
          : m === MaterialId.RUBBLE;
      if (!match) continue;
      found.push({ x, z, dist: Math.hypot(x - fromX, z - fromZ) });
    }
  }

  found.sort((a, b) => a.dist - b.dist);
  const picked: Array<{ x: number; z: number }> = [];
  for (const f of found) {
    if (picked.every((p) => Math.hypot(p.x - f.x, p.z - f.z) >= 6)) {
      picked.push({ x: f.x, z: f.z });
      if (picked.length >= maxCount) break;
    }
  }
  return picked;
}
