import type { SeededRNG } from '@/core/rng';
import type {
  ConstructionProject,
  KnowledgeEntry,
  SalvageDeposit,
  StructureData,
  UtilityScoreEntry,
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
  deposits: SalvageDeposit[];
  knowledge: KnowledgeEntry[];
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
  targetKey: string;
  targetX: number;
  targetZ: number;
  targetStructureId: string | null;
  targetProjectId: string | null;
  targetDepositId: string | null;
  socialPartnerId: string | null;
  reservedResourceKey: string | null;
  reserveStore?: { structureId: string; kind: 'food' | 'wood' | 'stone'; amount: number };
  activeToolVisual: VillagerData['activeToolVisual'];
  path: NavPoint[];
  pathStatus: VillagerData['pathStatus'];
  duration: number;
  candidatePoints: Array<{ x: number; z: number; accepted: boolean }>;
}

export const UTILITY_WEIGHTS = {
  evacuateBase: 1.05,
  thirstUrgency: 0.98,
  hungerUrgency: 0.95,
  energyUrgency: 0.82,
  nightRestBonus: 0.34,
  deliverCarried: 0.80,
  harvestMature: 0.72,
  buildProject: 0.70,
  fetchMaterial: 0.67,
  repairDamaged: 0.65,
  plantFarm: 0.62,
  salvageDeposit: 0.60,
  gatherWoodBase: 0.50,
  gatherStoneBase: 0.46,
  tendFarmBase: 0.44,
  regroupBase: 0.36,
  scoutBase: 0.34,
  socializeBase: 0.30,
  commitmentBonus: 0.14,
} as const;

export function isTargetFailedRecently(
  v: VillagerData,
  key: string,
  tick: number,
  navRevision: number
): boolean {
  for (let i = v.failedTargets.length - 1; i >= 0; i--) {
    const f = v.failedTargets[i];
    // Expire by time OR if nav revision advanced significantly (nearby route may have reopened!)
    if (tick >= f.untilTick || (navRevision - f.navRevision >= 3 && tick >= f.untilTick - 120)) {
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
  reason: string,
  tick: number,
  navRevision: number,
  cooldownTicks = 160
): void {
  const existing = v.failedTargets.find((f) => f.key === key);
  if (existing) {
    existing.untilTick = tick + cooldownTicks;
    existing.navRevision = navRevision;
    existing.reason = reason;
  } else {
    v.failedTargets.push({ key, x, z, reason, untilTick: tick + cooldownTicks, navRevision });
    if (v.failedTargets.length > 16) {
      v.failedTargets.shift();
    }
  }
}

/**
 * Hard emergency safety override independent of ordinary utility weights.
 * Immediately interrupts farming, building, gathering, resting, socializing, or unsafe routes.
 */
export function needsEmergencyInterrupt(
  v: VillagerData,
  fluids: FluidHeatSystem,
  nav: NavGrid
): { triggered: boolean; reason: string } {
  const localLava = fluids.getLavaAt(v.x, v.z);
  const localHeat = fluids.getHeatAt(v.x, v.z);
  const localWater = fluids.getWaterAt(v.x, v.z);
  const navHaz = nav.getHazardAt(v.x, v.z);

  if (localLava > 0.03) {
    return { triggered: true, reason: 'Molten lava encroaching nearby' };
  }
  if (localHeat > 0.32) {
    return { triggered: true, reason: 'Dangerous ground heat detected' };
  }
  if (localWater > 1.45 && !nav.isBridgeCell[nav.toNav(v.x, v.z)[1] * nav.width + nav.toNav(v.x, v.z)[0]]) {
    return { triggered: true, reason: 'Rising deep floodwater' };
  }
  if (navHaz > 0.42) {
    return { triggered: true, reason: 'Hazardous terrain conditions' };
  }
  if (v.fear >= 44) {
    return { triggered: true, reason: 'High alarm from nearby disaster' };
  }

  // Monitor upcoming path waypoints for newly encroaching lava/water/collapses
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
 * Plans an emergency evacuation route using predictive downhill hazard risk +
 * connected reachable refuge candidates!
 */
export function planEvacuationAction(
  v: VillagerData,
  ctx: UtilityContext,
  reason: string
): PlannedAction {
  const candidates = ctx.nav.findSafeSiteCandidates(v.x, v.z, false, 5, true);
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
      const routeScore = cand.score - res.cost * 0.42 - res.hazardExposure * 38 - cand.predictedRisk * 60;
      if (routeScore > bestScore) {
        bestScore = routeScore;
        bestAction = {
          activity: 'evacuating',
          score: 1.05,
          reason,
          goalLabel: 'Evacuating to higher safe ground',
          destinationLabel: `Highland refuge (${Math.round(cand.x)}, ${Math.round(cand.z)})`,
          targetKey: key,
          targetX: cand.x,
          targetZ: cand.z,
          targetStructureId: null,
          targetProjectId: null,
          targetDepositId: null,
          socialPartnerId: null,
          reservedResourceKey: null,
          activeToolVisual: 'none',
          path: res.path,
          pathStatus: 'success',
          duration: 3.4,
          candidatePoints: debugPts,
        };
      }
      if (res.hazardExposure < 1.2 || debugPts.filter((p) => p.accepted).length >= 2) break;
    } else {
      debugPts.push({ x: cand.x, z: cand.z, accepted: false });
      if (res.status === 'unreachable') {
        rememberFailedTarget(v, key, cand.x, cand.z, 'unreachable', ctx.tick, ctx.nav.navRevision, 120);
      }
    }
  }

  if (bestAction) return bestAction;

  // Short-range local reposition away from immediate lava/water
  const dirs = [
    [6, 0], [-6, 0], [0, 6], [0, -6],
    [5, 5], [-5, 5], [5, -5], [-5, -5],
  ];
  let bestLocal: { x: number; z: number; risk: number } | null = null;
  for (const [dx, dz] of dirs) {
    const tx = Math.max(4, Math.min(ctx.world.sizeX - 5, v.x + dx));
    const tz = Math.max(4, Math.min(ctx.world.sizeZ - 5, v.z + dz));
    if (!ctx.nav.isWalkableVoxel(tx, tz)) continue;
    if (!ctx.nav.areVoxelsConnected(v.x, v.z, tx, tz)) continue;
    const risk = ctx.nav.getPredictedHazardAt(tx, tz);
    if (!bestLocal || risk < bestLocal.risk) {
      bestLocal = { x: tx, z: tz, risk };
    }
  }

  if (bestLocal && bestLocal.risk < ctx.nav.getPredictedHazardAt(v.x, v.z) - 0.03) {
    const res = ctx.nav.findPath(v.x, v.z, bestLocal.x, bestLocal.z, { avoidHazard: false, urgent: true });
    if (res.status === 'success' && res.path.length > 0) {
      return {
        activity: 'evacuating',
        score: 0.98,
        reason: `${reason} — retreating to safer footing`,
        goalLabel: 'Retreating from immediate hazard',
        destinationLabel: `Safer ground (${Math.round(bestLocal.x)}, ${Math.round(bestLocal.z)})`,
        targetKey: `evac_local:${Math.round(bestLocal.x)}:${Math.round(bestLocal.z)}`,
        targetX: bestLocal.x,
        targetZ: bestLocal.z,
        targetStructureId: null,
        targetProjectId: null,
        targetDepositId: null,
        socialPartnerId: null,
        reservedResourceKey: null,
        activeToolVisual: 'none',
        path: res.path,
        pathStatus: 'success',
        duration: 1.0,
        candidatePoints: debugPts,
      };
    }
  }

  return {
    activity: 'trapped',
    score: 0.95,
    reason: 'No reachable escape route found',
    goalLabel: 'Trapped — no viable route to safety',
    destinationLabel: 'Stranded',
    targetKey: 'trapped',
    targetX: v.x,
    targetZ: v.z,
    targetStructureId: null,
    targetProjectId: null,
    targetDepositId: null,
    socialPartnerId: null,
    reservedResourceKey: null,
    activeToolVisual: 'none',
    path: [],
    pathStatus: 'unreachable',
    duration: 1.6,
    candidatePoints: debugPts,
  };
}

/**
 * Evaluates actions & destinations TOGETHER using normalized utility curves,
 * physical local inventories, explicit navigable interaction points, travel cost,
 * role/personality modifiers, and transparent rejection reasons for debug observability!
 */
export function evaluateUtilityDecision(
  v: VillagerData,
  ctx: UtilityContext
): { chosen: PlannedAction; ranked: UtilityScoreEntry[] } {
  const region = ctx.nav.getRegionAtVoxel(v.x, v.z);

  // Measure local reachable physical food & timber in THIS villager's connected region!
  let localFood = 0;
  let localWood = 0;
  let localStone = 0;
  for (const s of ctx.structures) {
    if (s.state === 'ruined') continue;
    const ip = ctx.nav.pickBestInteractionPoint(v.x, v.z, s);
    if (!ip) continue;
    localFood += Math.max(0, s.inventory.food - s.reservedOut.food);
    localWood += Math.max(0, s.inventory.wood - s.reservedOut.wood);
    localStone += Math.max(0, s.inventory.stone - s.reservedOut.stone);
  }

  const rawCandidates: Array<{ action: VillagerActivity; score: number; reason: string }> = [];
  const addCand = (action: VillagerActivity, score: number, reason: string) => {
    const clamped = Math.max(0, Math.min(1.25, score));
    const commitBoost =
      v.activity === action && ctx.tick < v.commitmentUntilTick ? UTILITY_WEIGHTS.commitmentBonus : 0;
    const jitter = (ctx.rng.next() - 0.5) * 0.035;
    rawCandidates.push({ action, score: Math.max(0, clamped + commitBoost + jitter), reason });
  };

  // 1. Personal survival needs (smooth convex urgency curves — critical needs ALWAYS dominate)
  if (v.thirst > 36) {
    const t = Math.max(0, (v.thirst - 34) / 66);
    const boost = v.thirst > 72 ? 0.25 : 0;
    addCand(
      'seeking_water',
      UTILITY_WEIGHTS.thirstUrgency * Math.pow(t, 1.3) + boost,
      v.thirst > 72 ? 'Critical thirst' : 'Needs fresh water'
    );
  }

  if (v.hunger > 36) {
    const t = Math.max(0, (v.hunger - 34) / 66);
    const boost = v.hunger > 72 ? 0.24 : 0;
    addCand(
      'eating',
      UTILITY_WEIGHTS.hungerUrgency * Math.pow(t, 1.3) + boost,
      v.hunger > 72 ? 'Severe hunger' : 'Hungry — seeking meal'
    );
  }

  const fatigueCurve = Math.pow(Math.max(0, (68 - v.energy) / 68), 1.35);
  const restScore =
    UTILITY_WEIGHTS.energyUrgency * fatigueCurve + (ctx.isNight ? UTILITY_WEIGHTS.nightRestBonus : 0);
  if (restScore > 0.22) {
    addCand('resting', restScore, ctx.isNight ? 'Nightfall — returning to shelter' : 'Low energy — needs rest');
  }

  // 2. Deliver already-carried physical cargo (food -> storehouse, wood/stone -> project or storehouse)
  if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
    addCand(
      'delivering',
      UTILITY_WEIGHTS.deliverCarried + v.diligence * 0.1,
      `Carrying ${v.carryingAmount} ${v.carryingKind}`
    );
  }

  // 3. Agriculture: harvest mature crops -> plant uncultivated fields -> tend growing crops
  const matureFarms = ctx.structures.filter(
    (s) => s.kind === 'farm' && s.state === 'intact' && s.farm && s.farm.stage === 'mature' && s.farm.yieldReady > 0
  );
  const unplantedFarms = ctx.structures.filter(
    (s) => s.kind === 'farm' && s.state === 'intact' && s.farm && s.farm.stage === 'uncultivated'
  );
  const growingFarms = ctx.structures.filter(
    (s) => s.kind === 'farm' && s.state === 'intact' && s.farm && (s.farm.stage === 'planted' || s.farm.stage === 'growing')
  );

  const foodUrgency = localFood < 35 ? 1.38 : localFood < 75 ? 1.15 : 0.82;
  if (matureFarms.length > 0 && v.carryingKind === 'none') {
    const roleMul = v.role === 'farmer' ? 1.28 : 0.92;
    addCand(
      'harvesting',
      UTILITY_WEIGHTS.harvestMature * roleMul * foodUrgency * (0.85 + v.diligence * 0.2),
      localFood < 35 ? 'Low food — harvesting mature crops' : 'Mature crops ready to harvest'
    );
  }
  if (unplantedFarms.length > 0 && v.carryingKind === 'none') {
    const roleMul = v.role === 'farmer' ? 1.32 : 0.78;
    addCand(
      'planting',
      UTILITY_WEIGHTS.plantFarm * roleMul * foodUrgency * (0.85 + v.diligence * 0.2),
      'Replanting open farmland'
    );
  }
  if (growingFarms.length > 0 && v.carryingKind === 'none' && v.role === 'farmer') {
    addCand(
      'farming',
      UTILITY_WEIGHTS.tendFarmBase * (0.85 + v.diligence * 0.25),
      'Tending growing crops'
    );
  }

  // 4. Community Construction Projects & Material Logistics (strictly physical!)
  const localProjects = ctx.projects.filter(
    (p) => p.active && (p.communityRegionId === 0 || region === 0 || p.communityRegionId === region)
  );
  if (localProjects.length > 0) {
    const roleMul = v.role === 'builder' ? 1.26 : 0.92 + v.cooperation * 0.14;
    const needsWorkOrPrep = localProjects.some(
      (p) =>
        p.stage === 'site_prep' ||
        (p.woodDelivered >= p.woodRequired && p.stoneDelivered >= p.stoneRequired)
    );
    const needsWood = localProjects.some((p) => p.woodDelivered < p.woodRequired);
    const needsStone = localProjects.some((p) => p.stoneDelivered < p.stoneRequired);

    if (needsWorkOrPrep) {
      addCand(
        'building',
        UTILITY_WEIGHTS.buildProject * roleMul * (0.85 + v.diligence * 0.25),
        'Working on active construction project'
      );
    }
    if (v.carryingKind === 'none' && ((needsWood && localWood >= 2) || (needsStone && localStone >= 2))) {
      addCand(
        'fetching_material',
        UTILITY_WEIGHTS.fetchMaterial * roleMul,
        'Fetching materials from storage for construction'
      );
    }
    if (v.carryingKind === 'none' && needsWood && localWood < 4) {
      addCand('gathering_wood', 0.66 * roleMul, 'Gathering timber needed for shelter construction');
    }
    if (v.carryingKind === 'none' && needsStone && localStone < 4) {
      addCand('gathering_stone', 0.65 * roleMul, 'Gathering stone needed for shelter construction');
    }
  }

  // 5. Repair damaged bridges & shelters (prioritizing bridges!)
  const damagedStructs = ctx.structures.filter((s) => s.state === 'damaged' && s.kind !== 'farm');
  if (damagedStructs.length > 0) {
    const roleMul = v.role === 'builder' ? 1.24 : 0.88 + v.cooperation * 0.14;
    if (v.carryingKind === 'wood' || localWood >= 2) {
      addCand(
        'repairing',
        UTILITY_WEIGHTS.repairDamaged * roleMul,
        'Repairing damaged village infrastructure'
      );
    }
  }

  // 6. Salvage physical resource deposits (e.g., from destroyed storehouses or collapses)
  if (ctx.deposits.length > 0 && v.carryingKind === 'none') {
    addCand(
      'salvaging',
      UTILITY_WEIGHTS.salvageDeposit * (0.88 + v.diligence * 0.2),
      'Recovering loose supplies from salvage deposit'
    );
  }

  // 7. Ordinary material gathering (material-faithful: trees -> wood, rocks/rubble -> stone)
  if (v.carryingKind === 'none' && localWood < 55) {
    const roleMul = v.role === 'forager' ? 1.22 : v.role === 'builder' ? 1.05 : 0.78;
    addCand('gathering_wood', UTILITY_WEIGHTS.gatherWoodBase * roleMul * (0.85 + v.diligence * 0.22), 'Replenishing timber reserves');
  }
  if (v.carryingKind === 'none' && localStone < 35) {
    const roleMul = v.role === 'builder' ? 1.18 : v.role === 'forager' ? 1.0 : 0.72;
    addCand('gathering_stone', UTILITY_WEIGHTS.gatherStoneBase * roleMul * (0.85 + v.diligence * 0.22), 'Gathering building stone');
  }

  // 8. Meaningful Scouting & Partner-Tracked Socializing
  const scoutWeight =
    UTILITY_WEIGHTS.scoutBase * (v.role === 'scout' ? 1.55 : 0.65) * (0.65 + v.curiosity * 0.65);
  addCand(
    'scouting',
    scoutWeight,
    v.role === 'scout' ? 'Scouting crossings, forests & high ground' : 'Surveying surroundings'
  );

  const socialWeight = UTILITY_WEIGHTS.socializeBase * (0.65 + v.sociability * 0.72);
  addCand('socializing', socialWeight, 'Checking in with a neighbor');

  if (v.fear > 14 && v.fear < 44) {
    addCand('regrouping', UTILITY_WEIGHTS.regroupBase + v.sociability * 0.24 + v.caution * 0.16, 'Regrouping with nearby survivors');
  }

  rawCandidates.sort((a, b) => b.score - a.score);

  const diagnosticScores: UtilityScoreEntry[] = [];
  let chosenPlan: PlannedAction | null = null;

  for (const cand of rawCandidates) {
    if (chosenPlan) {
      diagnosticScores.push({ action: cand.action, score: cand.score, reason: cand.reason, status: 'available' });
      continue;
    }

    const resolved = resolveActionTarget(v, cand, ctx);
    if (resolved.plan) {
      chosenPlan = resolved.plan;
      diagnosticScores.push({ action: cand.action, score: cand.score, reason: cand.reason, status: 'chosen' });
    } else {
      diagnosticScores.push({
        action: cand.action,
        score: cand.score,
        reason: resolved.rejectReason || cand.reason,
        status: resolved.rejectStatus,
      });
    }
  }

  if (chosenPlan) {
    return { chosen: chosenPlan, ranked: diagnosticScores.slice(0, 6) };
  }

  // Truthful fallback reason when essential targets are unreachable (e.g. food/water cut off)
  const topFailed = diagnosticScores[0];
  const fallbackReason = topFailed
    ? `Unable to reach target for ${topFailed.action}: ${topFailed.reason}`
    : 'No reachable tasks currently available';

  return {
    chosen: {
      activity: 'idle',
      score: 0.1,
      reason: fallbackReason,
      goalLabel: 'Waiting and assessing surroundings',
      destinationLabel: 'In place',
      targetKey: 'idle',
      targetX: v.x,
      targetZ: v.z,
      targetStructureId: null,
      targetProjectId: null,
      targetDepositId: null,
      socialPartnerId: null,
      reservedResourceKey: null,
      activeToolVisual: 'none',
      path: [],
      pathStatus: 'none',
      duration: 1.6,
      candidatePoints: [],
    },
    ranked: diagnosticScores.slice(0, 6),
  };
}

function resolveActionTarget(
  v: VillagerData,
  entry: { action: VillagerActivity; score: number; reason: string },
  ctx: UtilityContext
): { plan: PlannedAction | null; rejectReason: string; rejectStatus: 'rejected' | 'unreachable' } {
  const debugPts: Array<{ x: number; z: number; accepted: boolean }> = [];

  switch (entry.action) {
    case 'seeking_water': {
      const candidates = ctx.nav.findWaterCandidates(v.x, v.z, 6);
      if (candidates.length === 0) {
        return { plan: null, rejectReason: 'No reachable fresh water in region', rejectStatus: 'unreachable' };
      }
      for (const c of candidates) {
        const key = `water:${Math.round(c.x / 3)}:${Math.round(c.z / 3)}`;
        if (v.thirst < 78 && isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) {
          debugPts.push({ x: c.x, z: c.z, accepted: false });
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, c.x, c.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          debugPts.push({ x: c.x, z: c.z, accepted: true });
          return {
            plan: {
              activity: 'seeking_water',
              score: entry.score,
              reason: entry.reason,
              goalLabel: 'Walking to fresh water to drink',
              destinationLabel: `Water's edge (${Math.round(c.x)}, ${Math.round(c.z)})`,
              targetKey: key,
              targetX: c.x,
              targetZ: c.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 2.0,
              candidatePoints: debugPts,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        debugPts.push({ x: c.x, z: c.z, accepted: false });
        if (res.status === 'unreachable') {
          rememberFailedTarget(v, key, c.x, c.z, 'unreachable', ctx.tick, ctx.nav.navRevision);
        }
      }
      return { plan: null, rejectReason: 'All candidate water banks blocked', rejectStatus: 'unreachable' };
    }

    case 'eating': {
      // Check reachable physical storage buildings with actual unreserved food!
      const storesWithFood: Array<{ s: StructureData; ip: NavPoint; dist: number }> = [];
      for (const s of ctx.structures) {
        if (s.state === 'ruined') continue;
        if (s.inventory.food - s.reservedOut.food < 1.0) continue;
        const ip = ctx.nav.pickBestInteractionPoint(v.x, v.z, s);
        if (!ip) continue;
        storesWithFood.push({ s, ip, dist: Math.hypot(ip.x - v.x, ip.z - v.z) });
      }
      storesWithFood.sort((a, b) => a.dist - b.dist);

      for (const { s, ip } of storesWithFood) {
        const key = `food:${s.id}`;
        // Under severe hunger, only skip genuinely unreachable stores — never starve due to brief crowd bump!
        if (v.hunger < 78 && isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'eating',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Eating stored provisions at ${s.name}`,
              destinationLabel: s.name,
              targetKey: key,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              reserveStore: { structureId: s.id, kind: 'food', amount: 1.5 },
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 2.0,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        if (res.status === 'unreachable') {
          rememberFailedTarget(v, key, ip.x, ip.z, 'unreachable', ctx.tick, ctx.nav.navRevision);
        }
      }

      // Fallback: if no storehouse has food, forage directly from a reachable mature farm!
      const matureFarms = ctx.structures
        .filter((s) => s.kind === 'farm' && s.state === 'intact' && s.farm && s.farm.stage === 'mature' && s.farm.yieldReady > 0)
        .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
        .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
        .sort((a, b) => Math.hypot(a.ip.x - v.x, a.ip.z - v.z) - Math.hypot(b.ip.x - v.x, b.ip.z - v.z));

      for (const { s, ip } of matureFarms) {
        const key = `eat_farm:${s.id}`;
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'harvesting',
              score: entry.score,
              reason: 'No reachable storehouse food — harvesting field directly',
              goalLabel: `Foraging mature crops at ${s.name}`,
              destinationLabel: s.name,
              targetKey: key,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'hoe',
              path: res.path,
              pathStatus: 'success',
              duration: 2.6,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }

      return { plan: null, rejectReason: 'No reachable food storage or mature crops', rejectStatus: 'unreachable' };
    }

    case 'resting': {
      const shelters = ctx.structures
        .filter((s) => s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged'))
        .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
        .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
        .sort((a, b) => {
          const homeA = a.s.id === v.homeId ? -45 : 0;
          const homeB = b.s.id === v.homeId ? -45 : 0;
          const occA = (ctx.shelterOccupancy.get(a.s.id) ?? 0) >= a.s.shelterCapacity ? 45 : 0;
          const occB = (ctx.shelterOccupancy.get(b.s.id) ?? 0) >= b.s.shelterCapacity ? 45 : 0;
          return (
            Math.hypot(a.ip.x - v.x, a.ip.z - v.z) + homeA + occA -
            (Math.hypot(b.ip.x - v.x, b.ip.z - v.z) + homeB + occB)
          );
        });

      for (const { s, ip } of shelters.slice(0, 5)) {
        const key = `shelter:${s.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'resting',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Resting at ${s.name}`,
              destinationLabel: s.name,
              targetKey: key,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 5.0,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        if (res.status === 'unreachable') {
          rememberFailedTarget(v, key, ip.x, ip.z, 'unreachable', ctx.tick, ctx.nav.navRevision);
        }
      }
      return { plan: null, rejectReason: 'No reachable intact shelter', rejectStatus: 'unreachable' };
    }

    case 'delivering': {
      // Wood/stone goes directly to active reachable construction project needing it first!
      if (v.carryingKind === 'wood' || v.carryingKind === 'stone') {
        const neededProjs = ctx.projects
          .filter(
            (p) =>
              p.active &&
              (v.carryingKind === 'wood'
                ? p.woodDelivered < p.woodRequired
                : p.stoneDelivered < p.stoneRequired)
          )
          .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));

        for (const p of neededProjs) {
          const st = ctx.structures.find((s) => s.id === p.structureId);
          const ip = st ? ctx.nav.pickBestInteractionPoint(v.x, v.z, st) : null;
          const tx = ip ? ip.x : p.x;
          const tz = ip ? ip.z : p.z;
          const res = ctx.nav.findPath(v.x, v.z, tx, tz, { avoidHazard: true, caution: v.caution });
          if (res.status === 'success') {
            return {
              plan: {
                activity: 'delivering',
                score: entry.score,
                reason: `Delivering ${v.carryingKind} to ${p.name}`,
                goalLabel: `Delivering ${v.carryingKind} to ${p.name}`,
                destinationLabel: p.name,
                targetKey: `deliver_proj:${p.id}`,
                targetX: tx,
                targetZ: tz,
                targetStructureId: p.structureId,
                targetProjectId: p.id,
                targetDepositId: null,
                socialPartnerId: null,
                reservedResourceKey: null,
                activeToolVisual: 'none',
                path: res.path,
                pathStatus: 'success',
                duration: 1.2,
                candidatePoints: [{ x: tx, z: tz, accepted: true }],
              },
              rejectReason: '',
              rejectStatus: 'rejected',
            };
          }
        }
      }

      // Otherwise deliver to nearest reachable storehouse, barn, or intact camp
      const stores = ctx.structures
        .filter((s) => (s.kind === 'storehouse' || s.kind === 'barn' || s.kind === 'camp') && s.state !== 'ruined')
        .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
        .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
        .sort((a, b) => Math.hypot(a.ip.x - v.x, a.ip.z - v.z) - Math.hypot(b.ip.x - v.x, b.ip.z - v.z));

      for (const { s, ip } of stores) {
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'delivering',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Depositing ${v.carryingKind} at ${s.name}`,
              destinationLabel: s.name,
              targetKey: `deliver:${s.id}`,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 1.1,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'No reachable storage facility for delivery', rejectStatus: 'unreachable' };
    }

    case 'fetching_material': {
      const proj = ctx.projects.find(
        (p) => p.active && (p.woodDelivered < p.woodRequired || p.stoneDelivered < p.stoneRequired)
      );
      if (!proj) return { plan: null, rejectReason: 'No active project needing materials', rejectStatus: 'rejected' };

      const needKind: 'wood' | 'stone' = proj.woodDelivered < proj.woodRequired ? 'wood' : 'stone';
      const needAmt = Math.min(
        4,
        needKind === 'wood' ? proj.woodRequired - proj.woodDelivered : proj.stoneRequired - proj.stoneDelivered
      );

      const stores = ctx.structures
        .filter((s) => s.state !== 'ruined' && s.inventory[needKind] - s.reservedOut[needKind] >= 1)
        .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
        .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
        .sort((a, b) => Math.hypot(a.ip.x - v.x, a.ip.z - v.z) - Math.hypot(b.ip.x - v.x, b.ip.z - v.z));

      for (const { s, ip } of stores) {
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          const takeAmt = Math.min(needAmt, Math.floor(s.inventory[needKind] - s.reservedOut[needKind]));
          if (takeAmt < 1) continue;
          return {
            plan: {
              activity: 'fetching_material',
              score: entry.score,
              reason: `Picking up ${needKind} for ${proj.name}`,
              goalLabel: `Fetching ${takeAmt} ${needKind} from ${s.name}`,
              destinationLabel: s.name,
              targetKey: `fetch:${s.id}:${needKind}`,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: proj.id,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              reserveStore: { structureId: s.id, kind: needKind, amount: takeAmt },
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 1.2,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: `No reachable storage with ${needKind}`, rejectStatus: 'unreachable' };
    }

    case 'building': {
      const projects = ctx.projects
        .filter(
          (p) =>
            p.active &&
            ctx.fluids.getHeatAt(p.x, p.z) < 0.25 &&
            (p.stage === 'site_prep' || (p.woodDelivered >= p.woodRequired && p.stoneDelivered >= p.stoneRequired))
        )
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));

      for (const p of projects) {
        const key = `proj:${p.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const st = ctx.structures.find((s) => s.id === p.structureId);
        const ip = st ? ctx.nav.pickBestInteractionPoint(v.x, v.z, st) : null;
        const tx = ip ? ip.x : p.x;
        const tz = ip ? ip.z : p.z;
        const res = ctx.nav.findPath(v.x, v.z, tx, tz, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'building',
              score: entry.score,
              reason: entry.reason,
              goalLabel: p.stage === 'site_prep' ? `Preparing site for ${p.name}` : `Constructing ${p.name} (${p.stage})`,
              destinationLabel: p.name,
              targetKey: key,
              targetX: tx,
              targetZ: tz,
              targetStructureId: p.structureId,
              targetProjectId: p.id,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'hammer',
              path: res.path,
              pathStatus: 'success',
              duration: 3.0,
              candidatePoints: [{ x: tx, z: tz, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        rememberFailedTarget(v, key, tx, tz, res.status, ctx.tick, ctx.nav.navRevision);
      }
      return { plan: null, rejectReason: 'No reachable project ready for labor', rejectStatus: 'rejected' };
    }

    case 'repairing': {
      // Require carrying wood OR fetching wood first (no remote global consumption!)
      if (v.carryingKind !== 'wood' || v.carryingAmount < 2) {
        const woodStores = ctx.structures
          .filter((s) => s.state !== 'ruined' && s.inventory.wood - s.reservedOut.wood >= 2)
          .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
          .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
          .sort((a, b) => Math.hypot(a.ip.x - v.x, a.ip.z - v.z) - Math.hypot(b.ip.x - v.x, b.ip.z - v.z));

        for (const { s, ip } of woodStores) {
          const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
          if (res.status === 'success') {
            return {
              plan: {
                activity: 'fetching_material',
                score: entry.score,
                reason: 'Fetching repair timber from storage',
                goalLabel: `Fetching repair timber from ${s.name}`,
                destinationLabel: s.name,
                targetKey: `fetch_rep:${s.id}`,
                targetX: ip.x,
                targetZ: ip.z,
                targetStructureId: s.id,
                targetProjectId: null,
                targetDepositId: null,
                socialPartnerId: null,
                reservedResourceKey: null,
                reserveStore: { structureId: s.id, kind: 'wood', amount: 2 },
                activeToolVisual: 'none',
                path: res.path,
                pathStatus: 'success',
                duration: 1.2,
                candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
              },
              rejectReason: '',
              rejectStatus: 'rejected',
            };
          }
        }
        return { plan: null, rejectReason: 'Needs carried timber to repair', rejectStatus: 'rejected' };
      }

      const damaged = ctx.structures
        .filter((s) => s.state === 'damaged' && s.kind !== 'farm' && ctx.fluids.getHeatAt(s.centerX, s.centerZ) < 0.25)
        .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
        .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
        .sort((a, b) => {
          const pA = a.s.kind === 'bridge' ? -30 : a.s.shelterCapacity > 0 ? -15 : 0;
          const pB = b.s.kind === 'bridge' ? -30 : b.s.shelterCapacity > 0 ? -15 : 0;
          return Math.hypot(a.ip.x - v.x, a.ip.z - v.z) + pA - (Math.hypot(b.ip.x - v.x, b.ip.z - v.z) + pB);
        });

      for (const { s, ip } of damaged) {
        const key = `repair:${s.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'repairing',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Repairing ${s.name}`,
              destinationLabel: s.name,
              targetKey: key,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'hammer',
              path: res.path,
              pathStatus: 'success',
              duration: 3.2,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        rememberFailedTarget(v, key, ip.x, ip.z, res.status, ctx.tick, ctx.nav.navRevision);
      }
      return { plan: null, rejectReason: 'No reachable damaged structure', rejectStatus: 'unreachable' };
    }

    case 'harvesting':
    case 'planting':
    case 'farming': {
      const stageMatch =
        entry.action === 'harvesting'
          ? (s: StructureData) => s.farm?.stage === 'mature' && s.farm.yieldReady > 0
          : entry.action === 'planting'
          ? (s: StructureData) => s.farm?.stage === 'uncultivated'
          : (s: StructureData) => s.farm?.stage === 'planted' || s.farm?.stage === 'growing';

      const farms = ctx.structures
        .filter((s) => s.kind === 'farm' && s.state === 'intact' && stageMatch(s) && ctx.fluids.getHeatAt(s.centerX, s.centerZ) < 0.22)
        .map((s) => ({ s, ip: ctx.nav.pickBestInteractionPoint(v.x, v.z, s) }))
        .filter((x): x is { s: StructureData; ip: NonNullable<ReturnType<NavGrid['pickBestInteractionPoint']>> } => x.ip !== null)
        .sort((a, b) => Math.hypot(a.ip.x - v.x, a.ip.z - v.z) - Math.hypot(b.ip.x - v.x, b.ip.z - v.z));

      for (const { s, ip } of farms) {
        const key = `${entry.action}:${s.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: entry.action,
              score: entry.score,
              reason: entry.reason,
              goalLabel:
                entry.action === 'harvesting'
                  ? `Harvesting mature crops at ${s.name}`
                  : entry.action === 'planting'
                  ? `Planting seeds at ${s.name}`
                  : `Tending crops at ${s.name}`,
              destinationLabel: s.name,
              targetKey: key,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: s.id,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'hoe',
              path: res.path,
              pathStatus: 'success',
              duration: entry.action === 'harvesting' ? 2.6 : 3.0,
              candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        rememberFailedTarget(v, key, ip.x, ip.z, res.status, ctx.tick, ctx.nav.navRevision);
      }
      return { plan: null, rejectReason: 'No reachable matching farmland', rejectStatus: 'unreachable' };
    }

    case 'salvaging': {
      const deps = ctx.deposits
        .filter((d) => d.amount > 0 && (!d.reservedBy || d.reservedBy === v.id))
        .filter((d) => ctx.nav.areVoxelsConnected(v.x, v.z, d.x, d.z))
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));

      for (const d of deps.slice(0, 4)) {
        const key = `dep:${d.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, d.x, d.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'salvaging',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Salvaging ${d.kind} from ${d.sourceLabel}`,
              destinationLabel: d.sourceLabel,
              targetKey: key,
              targetX: d.x,
              targetZ: d.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: d.id,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'pick',
              path: res.path,
              pathStatus: 'success',
              duration: 2.2,
              candidatePoints: [{ x: d.x, z: d.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        rememberFailedTarget(v, key, d.x, d.z, res.status, ctx.tick, ctx.nav.navRevision);
      }
      return { plan: null, rejectReason: 'No reachable salvage deposits', rejectStatus: 'unreachable' };
    }

    case 'gathering_wood':
    case 'gathering_stone': {
      const isWood = entry.action === 'gathering_wood';
      const candidates = findResourceCandidates(ctx.world, ctx.nav, v.x, v.z, isWood ? 'wood' : 'stone', 6);
      for (const c of candidates) {
        const resKey = `${isWood ? 'wood' : 'stone'}:${c.x}:${c.z}`;
        if (ctx.reservedResources.has(resKey) && ctx.reservedResources.get(resKey) !== v.id) continue;
        if (isTargetFailedRecently(v, resKey, ctx.tick, ctx.nav.navRevision)) {
          debugPts.push({ x: c.x, z: c.z, accepted: false });
          continue;
        }
        const res = ctx.nav.findPath(v.x, v.z, c.x, c.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          debugPts.push({ x: c.x, z: c.z, accepted: true });
          return {
            plan: {
              activity: entry.action,
              score: entry.score,
              reason: entry.reason,
              goalLabel: isWood ? 'Cutting timber at forest edge' : 'Quarrying stone from rock/rubble',
              destinationLabel: isWood ? `Timber grove (${c.x}, ${c.z})` : `Stone outcrop (${c.x}, ${c.z})`,
              targetKey: resKey,
              targetX: c.x,
              targetZ: c.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: resKey,
              activeToolVisual: isWood ? 'axe' : 'pick',
              path: res.path,
              pathStatus: 'success',
              duration: 3.0,
              candidatePoints: debugPts,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
        debugPts.push({ x: c.x, z: c.z, accepted: false });
        rememberFailedTarget(v, resKey, c.x, c.z, res.status, ctx.tick, ctx.nav.navRevision);
      }
      return { plan: null, rejectReason: `No reachable ${isWood ? 'trees' : 'stone/rubble'}`, rejectStatus: 'unreachable' };
    }

    case 'socializing':
    case 'regrouping': {
      // Partner-tracked socializing: pick an actual available living neighbor (preferring friends!)
      const peers = ctx.villagers
        .filter(
          (o) =>
            o.id !== v.id &&
            o.status === 'alive' &&
            o.fear < 42 &&
            o.activity !== 'evacuating' &&
            o.activity !== 'resting' &&
            ctx.nav.areVoxelsConnected(v.x, v.z, o.x, o.z)
        )
        .sort((a, b) => {
          const fA = v.friendIds.includes(a.id) ? -14 : 0;
          const fB = v.friendIds.includes(b.id) ? -14 : 0;
          return Math.hypot(a.x - v.x, a.z - v.z) + fA - (Math.hypot(b.x - v.x, b.z - v.z) + fB);
        });

      for (const peer of peers.slice(0, 3)) {
        const res = ctx.nav.findPath(v.x, v.z, peer.x, peer.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: entry.action,
              score: entry.score,
              reason: entry.reason,
              goalLabel: entry.action === 'regrouping' ? `Regrouping with ${peer.name}` : `Visiting ${peer.name}`,
              destinationLabel: `With ${peer.name}`,
              targetKey: `social:${peer.id}`,
              targetX: peer.x,
              targetZ: peer.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: peer.id,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 2.8,
              candidatePoints: [{ x: peer.x, z: peer.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'No available neighbor nearby', rejectStatus: 'rejected' };
    }

    case 'scouting': {
      // Meaningful scouting: survey high ground, bridge crossings, or distant groves to populate community knowledge!
      const refuges = ctx.nav.findSafeSiteCandidates(v.x, v.z, false, 6, true);
      const targets: Array<{ x: number; z: number; label: string }> = refuges.map((r) => ({
        x: r.x,
        z: r.z,
        label: `High ground (${Math.round(r.x)}, ${Math.round(r.z)})`,
      }));
      for (const b of ctx.structures) {
        if (b.kind === 'bridge') {
          const ip = ctx.nav.pickBestInteractionPoint(v.x, v.z, b);
          if (ip) targets.push({ x: ip.x, z: ip.z, label: `${b.name} crossing` });
        }
      }

      if (targets.length > 0) {
        const pick = targets[Math.floor(ctx.rng.next() * targets.length)];
        const res = ctx.nav.findPath(v.x, v.z, pick.x, pick.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'scouting',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Scouting ${pick.label}`,
              destinationLabel: pick.label,
              targetKey: `scout:${Math.round(pick.x / 6)}:${Math.round(pick.z / 6)}`,
              targetX: pick.x,
              targetZ: pick.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 2.2,
              candidatePoints: [{ x: pick.x, z: pick.z, accepted: true }],
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'No reachable scouting destination', rejectStatus: 'unreachable' };
    }

    default:
      return { plan: null, rejectReason: 'Unsupported action', rejectStatus: 'rejected' };
  }
}

/**
 * Multi-candidate reachable material-faithful resource search:
 * - 'wood' -> WOOD / FOLIAGE trees ONLY
 * - 'stone' -> RUBBLE / COOLED_LAVA / ROCK outcrops ONLY
 */
export function findResourceCandidates(
  world: VoxelWorld,
  nav: NavGrid,
  fromX: number,
  fromZ: number,
  kind: 'wood' | 'stone',
  maxCount = 6
): Array<{ x: number; z: number }> {
  const startRegion = nav.getRegionAtVoxel(fromX, fromZ);
  const searchRange = 76;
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
          : m === MaterialId.RUBBLE || m === MaterialId.COOLED_LAVA || m === MaterialId.ROCK;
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
