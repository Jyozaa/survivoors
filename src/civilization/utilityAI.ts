import type { SeededRNG } from '@/core/rng';
import type {
  CarryKind,
  ConstructionProject,
  KnowledgeEntry,
  ResourceKind,
  SalvageDeposit,
  StructureData,
  StructureKind,
  UtilityScoreEntry,
  VillagerActivity,
  VillagerData,
} from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import { MaterialId } from '@/world/materials';
import type { VoxelWorld } from '@/world/VoxelWorld';
import { NavGrid, type NavPoint, type PathStatus } from './navigation';
import { PRODUCTION_RECIPES } from './technology';

export const UTILITY_WEIGHTS = {
  thirstUrgency: 1.06,
  hungerUrgency: 1.00,
  energyUrgency: 0.88,
  deliverCarried: 0.90,
  buildProject: 0.74,
  fetchMaterial: 0.72,
  repairDamaged: 0.76,
  salvageDeposit: 0.66,
  harvestMature: 0.74,
  forageBerries: 0.70,
  plantFarm: 0.62,
  tendFarmBase: 0.48,
  craftFacility: 0.62,
  mineMineral: 0.58,
  gatherWoodBase: 0.52,
  gatherStoneBase: 0.48,
  researchBase: 0.54,
  healBase: 0.64,
  studyBase: 0.58,
  scoutBase: 0.34,
  socializeBase: 0.28,
  regroupBase: 0.54,
  commitmentBonus: 0.14,
  nightRestBonus: 0.32,
} as const;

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
  villagers: VillagerData[];
  reservedResources: Map<string, string>;
  shelterOccupancy: Map<string, number>;
  discoveredTechs: Set<string>;
  activeResearchId: string | null;
  rng: SeededRNG;
}

export interface PlannedAction {
  activity: VillagerActivity;
  score: number;
  reason: string;
  goalLabel: string;
  destinationLabel: string;
  targetKey: string | null;
  targetX: number;
  targetZ: number;
  targetStructureId: string | null;
  targetProjectId: string | null;
  targetDepositId: string | null;
  socialPartnerId: string | null;
  reservedResourceKey: string | null;
  reserveStore?: { structureId: string; kind: ResourceKind; amount: number };
  activeToolVisual: VillagerData['activeToolVisual'];
  path: NavPoint[];
  pathStatus: PathStatus | 'none';
  duration: number;
  candidatePoints?: Array<{ x: number; z: number; accepted: boolean }>;
}

const STORAGE_KINDS: StructureKind[] = ['camp', 'granary', 'storehouse', 'barn', 'warehouse'];

export function isStorageStructure(kind: StructureKind): boolean {
  return STORAGE_KINDS.includes(kind);
}

export function isTargetFailedRecently(
  v: VillagerData,
  key: string,
  tick: number,
  navRevision: number
): boolean {
  for (let i = v.failedTargets.length - 1; i >= 0; i--) {
    const f = v.failedTargets[i];
    if (tick >= f.untilTick || (f.reason !== 'exhausted' && navRevision !== f.navRevision)) {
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
  cooldownTicks = 180
): void {
  const existing = v.failedTargets.find((f) => f.key === key);
  if (existing) {
    existing.untilTick = tick + cooldownTicks;
    existing.navRevision = navRevision;
    existing.reason = reason;
    return;
  }
  v.failedTargets.push({
    key,
    x,
    z,
    reason,
    untilTick: tick + cooldownTicks,
    navRevision,
  });
  if (v.failedTargets.length > 14) {
    v.failedTargets.shift();
  }
}

export function needsEmergencyInterrupt(
  v: VillagerData,
  fluids: FluidHeatSystem,
  nav: NavGrid
): { triggered: boolean; reason: string } {
  const lava = fluids.getLavaAt(v.x, v.z);
  const heat = fluids.getHeatAt(v.x, v.z);
  const water = v.inWaterDepth;
  const navHaz = nav.getHazardAt(v.x, v.z);

  if (lava > 0.04) return { triggered: true, reason: 'Molten lava nearby!' };
  if (heat > 0.30 || navHaz > 0.42) return { triggered: true, reason: 'Dangerous ground heat!' };
  if (water > 1.35) return { triggered: true, reason: 'Rising floodwater!' };

  const fearThreshold = 58 - v.caution * 14;
  if (v.fear >= fearThreshold) {
    return { triggered: true, reason: 'Fleeing volcanic threat' };
  }

  if (v.actionPhase === 'navigating' && v.path.length > v.pathIndex) {
    const maxLook = Math.min(v.path.length, v.pathIndex + 5);
    for (let i = v.pathIndex; i < maxLook; i++) {
      const wp = v.path[i];
      if (!nav.isWalkableVoxel(wp.x, wp.z) || nav.getHazardAt(wp.x, wp.z) > 0.48) {
        return { triggered: true, reason: 'Hazard obstructed route ahead!' };
      }
    }
  }

  return { triggered: false, reason: '' };
}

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
          duration: 3.0,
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

export function evaluateUtilityDecision(
  v: VillagerData,
  ctx: UtilityContext
): { chosen: PlannedAction; ranked: UtilityScoreEntry[] } {
  const region = ctx.nav.getRegionAtVoxel(v.x, v.z);
  const isYouthDependent = v.lifeStage === 'infant' || v.lifeStage === 'child';

  // Aggregate reachable local resources in this citizen's connected community region
  let localFood = 0;
  let localWood = 0;
  let localStone = 0;
  let localClay = 0;
  let localOre = 0;
  let localFuel = 0;
  let localMetal = 0;

  for (const s of ctx.structures) {
    if (s.state === 'ruined') continue;
    const ip = ctx.nav.pickBestInteractionPoint(v.x, v.z, s);
    if (!ip) continue;
    localFood += Math.max(0, s.inventory.food - s.reservedOut.food);
    localWood += Math.max(0, s.inventory.wood - s.reservedOut.wood);
    localStone += Math.max(0, s.inventory.stone - s.reservedOut.stone);
    localClay += Math.max(0, s.inventory.clay - s.reservedOut.clay);
    localOre += Math.max(0, s.inventory.ore - s.reservedOut.ore);
    localFuel += Math.max(0, s.inventory.fuel - s.reservedOut.fuel);
    localMetal += Math.max(0, s.inventory.metal - s.reservedOut.metal);
  }

  const rawCandidates: Array<{ action: VillagerActivity; score: number; reason: string }> = [];
  const addCand = (action: VillagerActivity, score: number, reason: string) => {
    const clamped = Math.max(0, Math.min(1.30, score));
    const commitBoost =
      v.activity === action && ctx.tick < v.commitmentUntilTick ? UTILITY_WEIGHTS.commitmentBonus : 0;
    const jitter = (ctx.rng.next() - 0.5) * 0.035;
    rawCandidates.push({ action, score: Math.max(0, clamped + commitBoost + jitter), reason });
  };

  // 1. Personal survival needs (apply across all life stages!)
  if (v.thirst > 35) {
    const t = Math.max(0, (v.thirst - 33) / 67);
    const boost = v.thirst > 70 ? 0.26 : 0;
    addCand(
      'seeking_water',
      UTILITY_WEIGHTS.thirstUrgency * Math.pow(t, 1.28) + boost,
      v.thirst > 70 ? 'Critical thirst' : 'Needs fresh water'
    );
  }

  if (v.hunger > 35) {
    const t = Math.max(0, (v.hunger - 33) / 67);
    const boost = v.hunger > 70 ? 0.25 : 0;
    addCand(
      'eating',
      UTILITY_WEIGHTS.hungerUrgency * Math.pow(t, 1.28) + boost,
      v.hunger > 70 ? 'Severe hunger' : 'Hungry — seeking meal'
    );
  }

  const fatigueCurve = Math.pow(Math.max(0, (68 - v.energy) / 68), 1.35);
  const restScore =
    UTILITY_WEIGHTS.energyUrgency * fatigueCurve + (ctx.isNight ? UTILITY_WEIGHTS.nightRestBonus : 0);
  if (restScore > 0.22) {
    addCand('resting', restScore, ctx.isNight ? 'Nightfall — returning to shelter' : 'Low energy — needs rest');
  }

  // Infants & Children do NOT perform adult heavy labor — they study at schools/libraries or stay safely near home/family!
  if (isYouthDependent) {
    if (v.lifeStage === 'child') {
      const hasSchool = ctx.structures.some(
        (s) => (s.kind === 'school' || s.kind === 'library' || s.kind === 'university') && s.state === 'intact'
      );
      if (hasSchool && !ctx.isNight) {
        addCand('studying', UTILITY_WEIGHTS.studyBase + v.curiosity * 0.16, 'Attending lessons at the academy');
      }
    }
    addCand('caring', 0.42, v.lifeStage === 'infant' ? 'Staying close to household hearth' : 'Learning beside elders');
    addCand('socializing', 0.34, 'Playing with nearby kin');
  } else {
    // 2. Deliver already-carried physical cargo
    if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
      addCand(
        'delivering',
        UTILITY_WEIGHTS.deliverCarried + v.diligence * 0.1,
        `Carrying ${v.carryingAmount} ${v.carryingKind}`
      );
    }

    // 3. Agriculture & Wild Foraging
    const cropUnlocked = ctx.discoveredTechs.has('crop_cultivation');
    const matureFarms = ctx.structures.filter(
      (s) =>
        (s.kind === 'farm' || s.kind === 'vertical_farm') &&
        s.state === 'intact' &&
        s.farm &&
        s.farm.stage === 'mature' &&
        s.farm.yieldReady > 0
    );
    const unplantedFarms = ctx.structures.filter(
      (s) => (s.kind === 'farm' || s.kind === 'vertical_farm') && s.state === 'intact' && s.farm && s.farm.stage === 'uncultivated'
    );
    const growingFarms = ctx.structures.filter(
      (s) =>
        (s.kind === 'farm' || s.kind === 'vertical_farm') &&
        s.state === 'intact' &&
        s.farm &&
        (s.farm.stage === 'planted' || s.farm.stage === 'growing')
    );

    const alivePop = Math.max(1, ctx.villagers.filter((c) => c.status === 'alive').length);
    const foodUrgency = localFood < alivePop * 1.4 ? 1.42 : localFood < alivePop * 2.8 ? 1.15 : 0.80;

    if (v.carryingKind === 'none' && (!cropUnlocked || matureFarms.length === 0 || localFood < alivePop * 1.5)) {
      const forageMul = v.role === 'forager' ? 1.28 : !cropUnlocked ? 1.12 : 0.72;
      if (!cropUnlocked || localFood < alivePop * 2.2) {
        addCand(
          'foraging_berries',
          UTILITY_WEIGHTS.forageBerries * forageMul * foodUrgency,
          !cropUnlocked ? 'Foraging wild berries & observing seeds' : 'Supplementing settlement food stores'
        );
      }
    }

    if (cropUnlocked && matureFarms.length > 0 && v.carryingKind === 'none') {
      const roleMul = v.role === 'farmer' ? 1.30 : 0.92;
      addCand(
        'harvesting',
        UTILITY_WEIGHTS.harvestMature * roleMul * foodUrgency * (0.85 + v.diligence * 0.2),
        'Harvesting ripe crops'
      );
    }
    if (cropUnlocked && unplantedFarms.length > 0 && v.carryingKind === 'none') {
      const roleMul = v.role === 'farmer' ? 1.32 : 0.80;
      addCand(
        'planting',
        UTILITY_WEIGHTS.plantFarm * roleMul * foodUrgency * (0.85 + v.diligence * 0.2),
        'Sowing seeds in open farmland'
      );
    }
    if (cropUnlocked && growingFarms.length > 0 && v.carryingKind === 'none' && v.role === 'farmer') {
      addCand('farming', UTILITY_WEIGHTS.tendFarmBase * (0.85 + v.diligence * 0.25), 'Tending growing crops');
    }

    // 4. Community Construction Projects & Material Logistics
    const localProjects = ctx.projects.filter(
      (p) => p.active && (p.communityRegionId === 0 || region === 0 || p.communityRegionId === region)
    );
    if (localProjects.length > 0) {
      const roleMul = v.role === 'builder' || v.role === 'engineer' ? 1.28 : 0.92 + v.cooperation * 0.14;
      const needsWorkOrPrep = localProjects.some(
        (p) =>
          p.stage === 'site_prep' ||
          (p.woodDelivered >= p.woodRequired &&
            p.stoneDelivered >= p.stoneRequired &&
            (p.extraDelivered ?? 0) >= (p.extraRequired ?? 0))
      );
      const needsWood = localProjects.some((p) => p.woodDelivered < p.woodRequired);
      const needsStone = localProjects.some((p) => p.stoneDelivered < p.stoneRequired);
      const extraProj = localProjects.find((p) => p.extraKind && (p.extraDelivered ?? 0) < (p.extraRequired ?? 0));

      if (needsWorkOrPrep) {
        addCand(
          'building',
          UTILITY_WEIGHTS.buildProject * roleMul * (0.85 + v.diligence * 0.25),
          'Constructing community architecture'
        );
      }
      const canFetchExtra =
        extraProj?.extraKind &&
        ctx.structures.some(
          (s) => s.state !== 'ruined' && s.inventory[extraProj.extraKind!] - s.reservedOut[extraProj.extraKind!] >= 1
        );
      if (
        v.carryingKind === 'none' &&
        ((needsWood && localWood >= 1) || (needsStone && localStone >= 1) || canFetchExtra)
      ) {
        addCand('fetching_material', UTILITY_WEIGHTS.fetchMaterial * roleMul, 'Hauling building materials to site');
      }
      if (v.carryingKind === 'none' && needsWood && localWood < 4) {
        addCand('gathering_wood', 0.68 * roleMul, 'Felling timber for active construction');
      }
      if (v.carryingKind === 'none' && needsStone && localStone < 4) {
        addCand('gathering_stone', 0.67 * roleMul, 'Quarrying stone for active construction');
      }
    }

    // 5. Repair damaged structures & bridges
    const damagedStructs = ctx.structures.filter((s) => s.state === 'damaged' && s.kind !== 'farm');
    if (damagedStructs.length > 0 && (v.carryingKind === 'wood' || localWood >= 2)) {
      const roleMul = v.role === 'builder' || v.role === 'engineer' ? 1.26 : 0.88 + v.cooperation * 0.14;
      addCand('repairing', UTILITY_WEIGHTS.repairDamaged * roleMul, 'Repairing damaged structure');
    }

    // 6. Salvage physical deposits
    if (ctx.deposits.length > 0 && v.carryingKind === 'none') {
      addCand('salvaging', UTILITY_WEIGHTS.salvageDeposit * (0.88 + v.diligence * 0.2), 'Recovering loose supplies');
    }

    // 7. Production Chains & Mineral Extraction (Clay, Ore, Coal, Kilns, Smithies, Factories)
    if (v.carryingKind === 'none') {
      if (ctx.discoveredTechs.has('pottery_storage') && localClay < 16) {
        const mul = v.role === 'craftsman' || v.role === 'forager' ? 1.18 : 0.76;
        addCand('gathering_clay', 0.50 * mul, 'Digging riverbank clay for kilns');
      }
      if (ctx.discoveredTechs.has('copper_working') && localOre < 18) {
        const mul = v.role === 'miner' ? 1.35 : v.role === 'builder' ? 0.95 : 0.70;
        addCand('mining_ore', UTILITY_WEIGHTS.mineMineral * mul, 'Mining metal-bearing ore veins');
      }
      if (ctx.discoveredTechs.has('steam_power') && localFuel < 18) {
        const mul = v.role === 'miner' || v.role === 'engineer' ? 1.30 : 0.72;
        addCand('mining_fuel', UTILITY_WEIGHTS.mineMineral * mul, 'Extracting coal fuel seams');
      }

      // Crafting at Workshops, Smithies, Watermills & Factories
      const canCraftAny = PRODUCTION_RECIPES.some(
        (r) =>
          ctx.discoveredTechs.has(r.requiredTech) &&
          ctx.structures.some(
            (s) =>
              r.facilityKinds.includes(s.kind) &&
              s.state === 'intact' &&
              (!r.requiresPower || s.powered)
          )
      );
      if (canCraftAny && (localClay >= 2 || localOre >= 2 || localMetal >= 1)) {
        const mul = v.role === 'craftsman' || v.role === 'engineer' ? 1.34 : 0.80;
        addCand('crafting', UTILITY_WEIGHTS.craftFacility * mul, 'Processing materials in workshop');
      }
    }

    // 8. Ordinary Timber & Stone Reserves
    if (v.carryingKind === 'none' && localWood < 48) {
      const roleMul = v.role === 'forager' || v.role === 'builder' ? 1.12 : 0.76;
      addCand('gathering_wood', UTILITY_WEIGHTS.gatherWoodBase * roleMul, 'Gathering timber');
    }
    if (v.carryingKind === 'none' && localStone < 34) {
      const roleMul = v.role === 'builder' || v.role === 'miner' ? 1.14 : 0.72;
      addCand('gathering_stone', UTILITY_WEIGHTS.gatherStoneBase * roleMul, 'Quarrying stone');
    }

    // 9. Knowledge Research & Healthcare
    if (ctx.activeResearchId && v.carryingKind === 'none') {
      const elderBonus = v.lifeStage === 'elder' ? 1.25 : 1.0;
      const roleMul = v.role === 'researcher' ? 1.45 : 0.75 + v.curiosity * 0.35 + v.education * 0.3;
      addCand('researching', UTILITY_WEIGHTS.researchBase * roleMul * elderBonus, 'Advancing civilization knowledge');
    }

    const hasClinic = ctx.structures.some((s) => (s.kind === 'clinic' || s.kind === 'hospital') && s.state === 'intact');
    const anySick = ctx.villagers.some((o) => o.status === 'alive' && (o.injured || o.diseased));
    if (hasClinic && (v.role === 'healer' || anySick) && v.carryingKind === 'none') {
      const mul = v.role === 'healer' ? 1.35 : 0.65;
      addCand('healing', UTILITY_WEIGHTS.healBase * mul, 'Tending public health at clinic');
    }

    // 10. Scouting & Socializing
    const scoutWeight =
      UTILITY_WEIGHTS.scoutBase * (v.role === 'scout' ? 1.55 : 0.62) * (0.65 + v.curiosity * 0.65);
    addCand('scouting', scoutWeight, 'Surveying valleys, resources & crossings');

    const socialWeight = UTILITY_WEIGHTS.socializeBase * (0.65 + v.sociability * 0.72);
    addCand('socializing', socialWeight, 'Conversing with kin & neighbors');

    if (v.fear > 14 && v.fear < 44) {
      addCand('regrouping', UTILITY_WEIGHTS.regroupBase + v.sociability * 0.24, 'Regrouping with survivors');
    }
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

  const topFailed = diagnosticScores[0];
  const fallbackReason = topFailed
    ? `Unable to reach target for ${topFailed.action}: ${topFailed.reason}`
    : 'Observing surroundings';

  return {
    chosen: {
      activity: 'idle',
      score: 0.1,
      reason: fallbackReason,
      goalLabel: 'Pausing to assess surroundings',
      destinationLabel: 'Nearby',
      targetKey: null,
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
      duration: 1.5,
    },
    ranked: diagnosticScores.slice(0, 6),
  };
}

function resolveActionTarget(
  v: VillagerData,
  entry: { action: VillagerActivity; score: number; reason: string },
  ctx: UtilityContext
): { plan: PlannedAction | null; rejectReason: string; rejectStatus: 'rejected' | 'unreachable' } {
  const region = ctx.nav.getRegionAtVoxel(v.x, v.z);

  const routeToStructureList = (
    list: StructureData[],
    activity: VillagerActivity,
    goalPrefix: string,
    tool: VillagerData['activeToolVisual'],
    duration: number,
    keyPrefix: string,
    ignoreFailedIfUrgent = false
  ): PlannedAction | null => {
    const cands: Array<{ s: StructureData; ip: NavPoint; dist: number }> = [];
    for (const s of list) {
      if (s.state === 'ruined') continue;
      const ip = ctx.nav.pickBestInteractionPoint(v.x, v.z, s);
      if (!ip) continue;
      cands.push({ s, ip, dist: Math.hypot(ip.x - v.x, ip.z - v.z) });
    }
    cands.sort((a, b) => a.dist - b.dist);

    for (const { s, ip } of cands) {
      const key = `${keyPrefix}:${s.id}`;
      if (!ignoreFailedIfUrgent && isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
      const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
      if (res.status === 'success') {
        return {
          activity,
          score: entry.score,
          reason: entry.reason,
          goalLabel: `${goalPrefix} ${s.name}`,
          destinationLabel: s.name,
          targetKey: key,
          targetX: ip.x,
          targetZ: ip.z,
          targetStructureId: s.id,
          targetProjectId: null,
          targetDepositId: null,
          socialPartnerId: null,
          reservedResourceKey: null,
          activeToolVisual: tool,
          path: res.path,
          pathStatus: 'success',
          duration,
          candidatePoints: [{ x: ip.x, z: ip.z, accepted: true }],
        };
      }
      if (res.status === 'unreachable') {
        rememberFailedTarget(v, key, ip.x, ip.z, 'unreachable', ctx.tick, ctx.nav.navRevision);
      }
    }
    return null;
  };

  switch (entry.action) {
    case 'seeking_water': {
      // Check built Wells or Water Treatment facilities first!
      const waterFacilities = ctx.structures.filter(
        (s) => (s.kind === 'well' || s.kind === 'water_treatment') && s.state === 'intact' && (!s.powerDemand || s.powered)
      );
      const wellPlan = routeToStructureList(
        waterFacilities,
        'seeking_water',
        'Drawing clean water at',
        'none',
        1.6,
        'well_water',
        v.thirst >= 78
      );
      if (wellPlan) return { plan: wellPlan, rejectReason: '', rejectStatus: 'rejected' };

      const candidates = ctx.nav.findWaterCandidates(v.x, v.z, 6);
      if (candidates.length === 0) {
        return { plan: null, rejectReason: 'No reachable fresh water', rejectStatus: 'unreachable' };
      }
      const debugPts: Array<{ x: number; z: number; accepted: boolean }> = [];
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
              goalLabel: 'Drinking fresh water',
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
              duration: 1.8,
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
      const storesWithFood = ctx.structures.filter(
        (s) => s.state !== 'ruined' && s.inventory.food - s.reservedOut.food >= 1.0
      );
      const plan = routeToStructureList(
        storesWithFood,
        'eating',
        'Eating stored rations at',
        'none',
        1.8,
        'food',
        v.hunger >= 78
      );
      if (plan && plan.targetStructureId) {
        plan.reserveStore = { structureId: plan.targetStructureId, kind: 'food', amount: 1.5 };
        return { plan, rejectReason: '', rejectStatus: 'rejected' };
      }

      // Fallback 1: mature farm
      const matureFarms = ctx.structures.filter(
        (s) => (s.kind === 'farm' || s.kind === 'vertical_farm') && s.state === 'intact' && s.farm && s.farm.stage === 'mature' && s.farm.yieldReady > 0
      );
      const farmPlan = routeToStructureList(
        matureFarms,
        'harvesting',
        'Foraging ripe crops at',
        'hoe',
        2.2,
        'eat_farm',
        true
      );
      if (farmPlan) return { plan: farmPlan, rejectReason: '', rejectStatus: 'rejected' };

      // Fallback 2: wild berry bushes!
      const berryPlan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        [MaterialId.BERRY_BUSH],
        'foraging_berries',
        entry.score,
        'Hungry — foraging wild berries directly',
        'Foraging wild berries',
        'Wild berry bush',
        'none',
        2.2
      );
      if (berryPlan) return { plan: berryPlan, rejectReason: '', rejectStatus: 'rejected' };

      return { plan: null, rejectReason: 'No reachable food in storage or wild', rejectStatus: 'unreachable' };
    }

    case 'resting': {
      const shelters = ctx.structures.filter(
        (s) => s.shelterCapacity > 0 && (s.state === 'intact' || s.state === 'damaged')
      );
      const scored: Array<{ s: StructureData; ip: NavPoint; score: number }> = [];
      for (const s of shelters) {
        const occ = ctx.shelterOccupancy.get(s.id) ?? 0;
        const cap = s.state === 'intact' ? s.shelterCapacity : Math.max(1, Math.floor(s.shelterCapacity * 0.5));
        if (occ >= cap && s.id !== v.homeId) continue;
        const ip = ctx.nav.pickBestInteractionPoint(v.x, v.z, s);
        if (!ip) continue;
        const dist = Math.hypot(ip.x - v.x, ip.z - v.z);
        const homeBonus = s.id === v.homeId ? -18 : 0;
        scored.push({ s, ip, score: dist + homeBonus + occ * 1.5 });
      }
      scored.sort((a, b) => a.score - b.score);

      for (const { s, ip } of scored) {
        const key = `rest:${s.id}`;
        if (v.energy > 18 && isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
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
              duration: 4.0,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      // Unsheltered rest on safe dry ground nearby so founders don't collapse while huts are being built!
      if (v.energy < 24 || ctx.isNight) {
        return {
          plan: {
            activity: 'resting',
            score: entry.score * 0.88,
            reason: 'Resting by the hearth under open sky',
            goalLabel: 'Resting under the stars',
            destinationLabel: 'Campground',
            targetKey: 'rest:ground',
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
            duration: 3.5,
          },
          rejectReason: '',
          rejectStatus: 'rejected',
        };
      }
      return { plan: null, rejectReason: 'No reachable shelter capacity', rejectStatus: 'rejected' };
    }

    case 'studying': {
      const schools = ctx.structures.filter(
        (s) => (s.kind === 'school' || s.kind === 'library' || s.kind === 'university') && s.state === 'intact'
      );
      const plan = routeToStructureList(schools, 'studying', 'Studying at', 'none', 3.4, 'study');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable school', rejectStatus: 'rejected' };
    }

    case 'caring': {
      const home = v.homeId ? ctx.structures.find((s) => s.id === v.homeId && s.state !== 'ruined') : null;
      const hearth = home ?? ctx.structures.find((s) => s.shelterCapacity > 0 && s.state !== 'ruined');
      if (hearth) {
        const plan = routeToStructureList([hearth], 'caring', 'Staying near', 'none', 2.6, 'care');
        if (plan) return { plan, rejectReason: '', rejectStatus: 'rejected' };
      }
      return { plan: null, rejectReason: 'Already nearby', rejectStatus: 'rejected' };
    }

    case 'delivering': {
      const kind = v.carryingKind;
      if (kind === 'none' || v.carryingAmount <= 0) {
        return { plan: null, rejectReason: 'Nothing carried', rejectStatus: 'rejected' };
      }

      // 1. Check active ConstructionProjects needing this exact carried resource!
      if (kind !== 'food') {
        const needProjs = ctx.projects.filter((p) => {
          if (!p.active) return false;
          if (p.communityRegionId !== 0 && region !== 0 && p.communityRegionId !== region) return false;
          if (kind === 'wood' && p.woodDelivered < p.woodRequired) return true;
          if (kind === 'stone' && p.stoneDelivered < p.stoneRequired) return true;
          if (p.extraKind === kind && (p.extraDelivered ?? 0) < (p.extraRequired ?? 0)) return true;
          return false;
        });

        for (const p of needProjs) {
          const st = ctx.structures.find((s) => s.id === p.structureId);
          const ip = st ? ctx.nav.pickBestInteractionPoint(v.x, v.z, st) : { x: p.x, z: p.z, kind: 'work' as const };
          if (!ip) continue;
          const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
          if (res.status === 'success') {
            return {
              plan: {
                activity: 'delivering',
                score: entry.score,
                reason: entry.reason,
                goalLabel: `Delivering ${kind} to ${p.name}`,
                destinationLabel: p.name,
                targetKey: `deliv_proj:${p.id}`,
                targetX: ip.x,
                targetZ: ip.z,
                targetStructureId: p.structureId,
                targetProjectId: p.id,
                targetDepositId: null,
                socialPartnerId: null,
                reservedResourceKey: null,
                activeToolVisual: 'none',
                path: res.path,
                pathStatus: 'success',
                duration: 1.0,
              },
              rejectReason: '',
              rejectStatus: 'rejected',
            };
          }
        }
      }

      // 2. Deliver to nearest reachable storage / workshop / hearth!
      const stores = ctx.structures.filter(
        (s) =>
          s.state === 'intact' &&
          (isStorageStructure(s.kind) ||
            ((kind === 'clay' || kind === 'ore' || kind === 'fuel' || kind === 'metal') &&
              (s.kind === 'workshop' || s.kind === 'smithy' || s.kind === 'factory')))
      );
      const fallbackStores = stores.length > 0 ? stores : ctx.structures.filter((s) => s.state === 'intact' && s.shelterCapacity > 0);
      const plan = routeToStructureList(fallbackStores, 'delivering', `Storing ${kind} at`, 'none', 1.0, 'store_deliv', true);
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable storage', rejectStatus: 'unreachable' };
    }

    case 'fetching_material': {
      const projs = ctx.projects.filter(
        (p) => p.active && (p.communityRegionId === 0 || region === 0 || p.communityRegionId === region)
      );
      for (const p of projs) {
        const neededKinds: Array<{ kind: ResourceKind; amt: number }> = [];
        if (p.woodDelivered < p.woodRequired) neededKinds.push({ kind: 'wood', amt: Math.min(4, p.woodRequired - p.woodDelivered) });
        if (p.stoneDelivered < p.stoneRequired) neededKinds.push({ kind: 'stone', amt: Math.min(4, p.stoneRequired - p.stoneDelivered) });
        if (p.extraKind && (p.extraDelivered ?? 0) < (p.extraRequired ?? 0)) {
          neededKinds.push({ kind: p.extraKind, amt: Math.min(3, (p.extraRequired ?? 0) - (p.extraDelivered ?? 0)) });
        }

        for (const nk of neededKinds) {
          const sources = ctx.structures.filter(
            (s) => s.state !== 'ruined' && s.inventory[nk.kind] - s.reservedOut[nk.kind] >= 1
          );
          const plan = routeToStructureList(sources, 'fetching_material', `Fetching ${nk.kind} from`, 'none', 1.0, `fetch_${nk.kind}`);
          if (plan && plan.targetStructureId) {
            const st = ctx.structures.find((s) => s.id === plan.targetStructureId)!;
            const avail = Math.floor(st.inventory[nk.kind] - st.reservedOut[nk.kind]);
            plan.reserveStore = { structureId: st.id, kind: nk.kind, amount: Math.max(1, Math.min(nk.amt, avail)) };
            plan.targetProjectId = p.id;
            return { plan, rejectReason: '', rejectStatus: 'rejected' };
          }
        }
      }
      return { plan: null, rejectReason: 'No stored construction materials available', rejectStatus: 'rejected' };
    }

    case 'building': {
      const projs = ctx.projects.filter(
        (p) =>
          p.active &&
          p.assignedWorkerIds.length < 4 &&
          (p.communityRegionId === 0 || region === 0 || p.communityRegionId === region) &&
          (p.stage === 'site_prep' ||
            (p.woodDelivered >= p.woodRequired &&
              p.stoneDelivered >= p.stoneRequired &&
              (p.extraDelivered ?? 0) >= (p.extraRequired ?? 0)))
      );
      for (const p of projs) {
        const st = ctx.structures.find((s) => s.id === p.structureId);
        const ip = st ? ctx.nav.pickBestInteractionPoint(v.x, v.z, st) : { x: p.x, z: p.z, kind: 'work' as const };
        if (!ip) continue;
        const key = `build:${p.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, ip.x, ip.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'building',
              score: entry.score,
              reason: entry.reason,
              goalLabel: p.stage === 'site_prep' ? `Clearing site for ${p.name}` : `Constructing ${p.name}`,
              destinationLabel: p.name,
              targetKey: key,
              targetX: ip.x,
              targetZ: ip.z,
              targetStructureId: p.structureId,
              targetProjectId: p.id,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'hammer',
              path: res.path,
              pathStatus: 'success',
              duration: 2.8,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'Awaiting material deliveries at site', rejectStatus: 'rejected' };
    }

    case 'repairing': {
      const damaged = ctx.structures
        .filter((s) => s.state === 'damaged' && s.kind !== 'farm')
        .sort((a, b) => (a.kind === 'bridge' ? -1 : 1) - (b.kind === 'bridge' ? -1 : 1));
      if (v.carryingKind !== 'wood' || v.carryingAmount < 2) {
        // Fetch wood from storage first!
        const woodStores = ctx.structures.filter((s) => s.state !== 'ruined' && s.inventory.wood - s.reservedOut.wood >= 2);
        const fetchPlan = routeToStructureList(woodStores, 'fetching_material', 'Fetching repair timber at', 'none', 1.0, 'fetch_rep');
        if (fetchPlan && fetchPlan.targetStructureId) {
          fetchPlan.reserveStore = { structureId: fetchPlan.targetStructureId, kind: 'wood', amount: 2 };
          return { plan: fetchPlan, rejectReason: '', rejectStatus: 'rejected' };
        }
        return { plan: null, rejectReason: 'Needs repair timber', rejectStatus: 'rejected' };
      }
      const plan = routeToStructureList(damaged, 'repairing', 'Repairing', 'hammer', 2.8, 'repair');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'Damaged structure unreachable', rejectStatus: 'unreachable' };
    }

    case 'harvesting': {
      const farms = ctx.structures.filter(
        (s) => (s.kind === 'farm' || s.kind === 'vertical_farm') && s.state === 'intact' && s.farm && s.farm.stage === 'mature' && s.farm.yieldReady > 0
      );
      const plan = routeToStructureList(farms, 'harvesting', 'Harvesting crops at', 'hoe', 2.4, 'harvest');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable mature crops', rejectStatus: 'rejected' };
    }

    case 'planting': {
      const farms = ctx.structures.filter(
        (s) => (s.kind === 'farm' || s.kind === 'vertical_farm') && s.state === 'intact' && s.farm && s.farm.stage === 'uncultivated'
      );
      const plan = routeToStructureList(farms, 'planting', 'Sowing crops at', 'hoe', 2.2, 'plant');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable uncultivated field', rejectStatus: 'rejected' };
    }

    case 'farming': {
      const farms = ctx.structures.filter(
        (s) =>
          (s.kind === 'farm' || s.kind === 'vertical_farm') &&
          s.state === 'intact' &&
          s.farm &&
          (s.farm.stage === 'planted' || s.farm.stage === 'growing')
      );
      const plan = routeToStructureList(farms, 'farming', 'Tending crops at', 'hoe', 2.6, 'tend');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No growing fields to tend', rejectStatus: 'rejected' };
    }

    case 'foraging_berries': {
      const plan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        [MaterialId.BERRY_BUSH],
        'foraging_berries',
        entry.score,
        entry.reason,
        'Foraging wild berries',
        'Berry grove',
        'none',
        2.2
      );
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No ripe berry bushes reachable', rejectStatus: 'unreachable' };
    }

    case 'gathering_wood': {
      const plan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        [MaterialId.WOOD],
        'gathering_wood',
        entry.score,
        entry.reason,
        'Felling timber',
        'Forest stand',
        'axe',
        2.8
      );
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable timber trees', rejectStatus: 'unreachable' };
    }

    case 'gathering_stone': {
      const plan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        [MaterialId.RUBBLE, MaterialId.COOLED_LAVA, MaterialId.ROCK, MaterialId.VOLCANIC_ROCK],
        'gathering_stone',
        entry.score,
        entry.reason,
        'Quarrying building stone',
        'Stone outcrop',
        'pick',
        2.8
      );
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable stone outcrop', rejectStatus: 'unreachable' };
    }

    case 'gathering_clay': {
      const plan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        [MaterialId.CLAY],
        'gathering_clay',
        entry.score,
        entry.reason,
        'Digging riverbank clay',
        'Clay bank',
        'hoe',
        2.5
      );
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable clay bank', rejectStatus: 'unreachable' };
    }

    case 'mining_ore': {
      const mines = ctx.structures.filter((s) => s.kind === 'mine' && s.state === 'intact');
      const minePlan = routeToStructureList(mines, 'mining_ore', 'Working ore shaft at', 'pick', 2.8, 'mine_ore');
      if (minePlan) return { plan: minePlan, rejectReason: '', rejectStatus: 'rejected' };

      const mats = ctx.discoveredTechs.has('iron_metallurgy')
        ? [MaterialId.IRON_ORE, MaterialId.COPPER_ORE]
        : [MaterialId.COPPER_ORE];
      const plan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        mats,
        'mining_ore',
        entry.score,
        entry.reason,
        'Mining metallic ore vein',
        'Mineral outcrop',
        'pick',
        3.0
      );
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable ore vein', rejectStatus: 'unreachable' };
    }

    case 'mining_fuel': {
      const mines = ctx.structures.filter((s) => s.kind === 'mine' && s.state === 'intact');
      const minePlan = routeToStructureList(mines, 'mining_fuel', 'Extracting coal at', 'pick', 2.8, 'mine_fuel');
      if (minePlan) return { plan: minePlan, rejectReason: '', rejectStatus: 'rejected' };

      const plan = findNearestMaterialHarvestPlan(
        v,
        ctx,
        [MaterialId.COAL],
        'mining_fuel',
        entry.score,
        entry.reason,
        'Mining coal seam',
        'Coal terrace',
        'pick',
        2.9
      );
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No reachable coal seam', rejectStatus: 'unreachable' };
    }

    case 'crafting': {
      const facilities = ctx.structures.filter(
        (s) =>
          s.state === 'intact' &&
          (s.kind === 'workshop' || s.kind === 'smithy' || s.kind === 'watermill' || s.kind === 'factory') &&
          (!s.powerDemand || s.powered)
      );
      const plan = routeToStructureList(facilities, 'crafting', 'Crafting materials at', 'hammer', 3.0, 'craft');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No operational workshop or factory', rejectStatus: 'rejected' };
    }

    case 'researching': {
      const academies = ctx.structures.filter(
        (s) =>
          s.state === 'intact' &&
          (s.kind === 'university' || s.kind === 'library' || s.kind === 'school') &&
          (!s.powerDemand || s.powered)
      );
      const targetList =
        academies.length > 0
          ? academies
          : ctx.structures.filter((s) => s.state !== 'ruined' && (s.isLandmark || s.shelterCapacity > 0)).slice(0, 2);
      const plan = routeToStructureList(targetList, 'researching', 'Studying discoveries at', 'none', 3.2, 'research');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No quiet research hearth available', rejectStatus: 'rejected' };
    }

    case 'healing': {
      const clinics = ctx.structures.filter(
        (s) => (s.kind === 'hospital' || s.kind === 'clinic') && s.state === 'intact' && (!s.powerDemand || s.powered)
      );
      const plan = routeToStructureList(clinics, 'healing', 'Tending patients at', 'none', 3.0, 'heal');
      return plan
        ? { plan, rejectReason: '', rejectStatus: 'rejected' }
        : { plan: null, rejectReason: 'No operational clinic', rejectStatus: 'rejected' };
    }

    case 'salvaging': {
      const avail = ctx.deposits
        .filter((d) => d.amount > 0 && (!d.reservedBy || d.reservedBy === v.id))
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      for (const dep of avail.slice(0, 4)) {
        const key = `dep:${dep.id}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        if (!ctx.nav.areVoxelsConnected(v.x, v.z, dep.x, dep.z)) continue;
        const res = ctx.nav.findPath(v.x, v.z, dep.x, dep.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: 'salvaging',
              score: entry.score,
              reason: entry.reason,
              goalLabel: `Salvaging ${dep.kind} from ${dep.sourceLabel}`,
              destinationLabel: dep.sourceLabel,
              targetKey: key,
              targetX: dep.x,
              targetZ: dep.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: dep.id,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 1.8,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'No reachable salvage deposits', rejectStatus: 'rejected' };
    }

    case 'scouting': {
      const sites = ctx.nav.findSafeSiteCandidates(v.x, v.z, false, 6, true);
      for (const site of sites) {
        if (Math.hypot(site.x - v.x, site.z - v.z) < 14) continue;
        const key = `scout:${Math.round(site.x / 8)}:${Math.round(site.z / 8)}`;
        if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;
        const res = ctx.nav.findPath(v.x, v.z, site.x, site.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success' && res.path.length > 0) {
          return {
            plan: {
              activity: 'scouting',
              score: entry.score,
              reason: entry.reason,
              goalLabel: 'Scouting frontier & resources',
              destinationLabel: `Frontier (${Math.round(site.x)}, ${Math.round(site.z)})`,
              targetKey: key,
              targetX: site.x,
              targetZ: site.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: null,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 2.0,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'No new frontier reachable', rejectStatus: 'rejected' };
    }

    case 'socializing':
    case 'regrouping': {
      const partners = ctx.villagers
        .filter(
          (o) =>
            o.id !== v.id &&
            o.status === 'alive' &&
            !o.insideStructureId &&
            o.activity !== 'evacuating' &&
            ctx.nav.areVoxelsConnected(v.x, v.z, o.x, o.z)
        )
        .sort((a, b) => {
          const prefA = a.id === v.partnerId ? -24 : v.friendIds.includes(a.id) ? -10 : 0;
          const prefB = b.id === v.partnerId ? -24 : v.friendIds.includes(b.id) ? -10 : 0;
          return Math.hypot(a.x - v.x, a.z - v.z) + prefA - (Math.hypot(b.x - v.x, b.z - v.z) + prefB);
        });

      for (const p of partners.slice(0, 3)) {
        const res = ctx.nav.findPath(v.x, v.z, p.x, p.z, { avoidHazard: true, caution: v.caution });
        if (res.status === 'success') {
          return {
            plan: {
              activity: entry.action,
              score: entry.score,
              reason: entry.reason,
              goalLabel:
                entry.action === 'regrouping'
                  ? `Regrouping with ${p.name}`
                  : p.id === v.partnerId
                  ? `Spending time with ${p.name}`
                  : `Conversing with ${p.name}`,
              destinationLabel: p.name,
              targetKey: `soc:${p.id}`,
              targetX: p.x,
              targetZ: p.z,
              targetStructureId: null,
              targetProjectId: null,
              targetDepositId: null,
              socialPartnerId: p.id,
              reservedResourceKey: null,
              activeToolVisual: 'none',
              path: res.path,
              pathStatus: 'success',
              duration: 2.0,
            },
            rejectReason: '',
            rejectStatus: 'rejected',
          };
        }
      }
      return { plan: null, rejectReason: 'No nearby neighbors reachable', rejectStatus: 'rejected' };
    }

    default:
      return { plan: null, rejectReason: 'Not applicable', rejectStatus: 'rejected' };
  }
}

function findNearestMaterialHarvestPlan(
  v: VillagerData,
  ctx: UtilityContext,
  mats: MaterialId[],
  activity: VillagerActivity,
  score: number,
  reason: string,
  goalLabel: string,
  destPrefix: string,
  tool: VillagerData['activeToolVisual'],
  duration: number
): PlannedAction | null {
  const world = ctx.world;
  const startRegion = ctx.nav.getRegionAtVoxel(v.x, v.z);
  const found: Array<{ x: number; z: number; walkX: number; walkZ: number; dist: number; key: string }> = [];

  const stride = 3;
  for (let z = 6; z < world.sizeZ - 6; z += stride) {
    for (let x = 6; x < world.sizeX - 6; x += stride) {
      const topY = world.heightMap[z * world.sizeX + x];
      if (topY <= 4) continue;
      let match = false;
      for (let y = topY - 1; y >= Math.max(3, topY - 4); y--) {
        if (mats.includes(world.getFast(x, y, z))) {
          match = true;
          break;
        }
      }
      if (!match) continue;

      const key = `res:${activity}:${Math.round(x / 3)}:${Math.round(z / 3)}`;
      const holder = ctx.reservedResources.get(key);
      if (holder && holder !== v.id) continue;
      if (isTargetFailedRecently(v, key, ctx.tick, ctx.nav.navRevision)) continue;

      const snap = ctx.nav.snapToWalkable(x, z, startRegion, true, 2);
      if (!snap) continue;
      const walkX = snap[0] * ctx.nav.cellSize + 1;
      const walkZ = snap[1] * ctx.nav.cellSize + 1;
      const dist = Math.hypot(walkX - v.x, walkZ - v.z);
      found.push({ x, z, walkX, walkZ, dist, key });
    }
  }

  found.sort((a, b) => a.dist - b.dist);

  for (const cand of found.slice(0, 5)) {
    const res = ctx.nav.findPath(v.x, v.z, cand.walkX, cand.walkZ, { avoidHazard: true, caution: v.caution });
    if (res.status === 'success') {
      return {
        activity,
        score,
        reason,
        goalLabel,
        destinationLabel: `${destPrefix} (${cand.x}, ${cand.z})`,
        targetKey: cand.key,
        targetX: cand.walkX,
        targetZ: cand.walkZ,
        targetStructureId: null,
        targetProjectId: null,
        targetDepositId: null,
        socialPartnerId: null,
        reservedResourceKey: cand.key,
        activeToolVisual: tool,
        path: res.path,
        pathStatus: 'success',
        duration,
        candidatePoints: [{ x: cand.walkX, z: cand.walkZ, accepted: true }],
      };
    }
    if (res.status === 'unreachable') {
      rememberFailedTarget(v, cand.key, cand.walkX, cand.walkZ, 'unreachable', ctx.tick, ctx.nav.navRevision);
    }
  }
  return null;
}

export type { CarryKind };
