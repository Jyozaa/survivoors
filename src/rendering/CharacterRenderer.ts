import * as THREE from 'three';
import type { CivilizationSystem } from '@/civilization/civilization';
import { getLifeStageScale } from '@/civilization/demographics';
import type { EraId, ResourceKind, SelectionTarget, StructureData, StructureKind, VillagerData } from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import type { GeneratedWorldResult } from '@/world/generator';
import { isBuildingMaterial } from '@/world/materials';
import { VOXEL_SCALE, VoxelWorld } from '@/world/VoxelWorld';
import {
  appearanceSignature,
  CARGO_MATERIALS,
  createSculptedVillagerRig,
  getSharedCharacterGeometries,
  type SculptedVillagerRig,
} from './CharacterMesher';

interface WildlifeMeshRig {
  root: THREE.Group;
  body: THREE.Group;
  leftWing?: THREE.Mesh;
  rightWing?: THREE.Mesh;
}

type PropKind = GeneratedWorldResult['propAnchors'][number]['kind'];

interface GroundedProp {
  mesh: THREE.Object3D;
  vx: number;
  vz: number;
  yOffset: number;
  kind: PropKind;
  phase: number;
  alive: boolean;
}

interface CampfireVisual {
  group: THREE.Group;
  flames: THREE.Mesh[];
  light: THREE.PointLight;
  prop: GroundedProp;
}

interface SmokePuff {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  baseScale: number;
}

/** Detailed articulated rigs are pooled up to this count; remaining outdoor citizens use instanced figurines. */
export const MAX_DETAILED_RIGS = 84;
const MAX_RIG_CACHE = 120;
const MAX_CROWD = 360;
const MAX_WINDOWS = 5200;

const NO_WINDOW_KINDS = new Set<StructureKind>(['farm', 'bridge', 'camp', 'well', 'mine', 'solar_spire']);
const SMOKE_KINDS = new Set<StructureKind>(['smithy', 'factory', 'power_plant', 'workshop']);

function lerpAngle(cur: number, target: number, t: number): number {
  return cur + (target - cur) * t;
}

function windowColorForEra(era: EraId): THREE.Color {
  if (era === 'tomorrow') return new THREE.Color('#BDEBF2');
  if (era === 'modern') return new THREE.Color('#F7E6B8');
  if (era === 'industrial') return new THREE.Color('#F3CF84');
  return new THREE.Color('#F4B65C');
}

/**
 * Renders the living civilization:
 * - Pooled sculpted articulated rigs (life-stage scaled, era-dressed) for the most relevant citizens.
 * - A two-draw-call instanced figurine crowd for additional outdoor citizens in large cities.
 * - Citizens occupying urban buildings are hidden (their presence is shown via lit windows).
 * - Power-aware window lighting derived from actual intact wall voxels & grid power state.
 * - Chimney smoke only from facilities that are genuinely producing.
 * - The Founders' campfire, grounded props, wildlife and physical salvage deposits.
 */
export class CharacterRenderer {
  readonly group = new THREE.Group();
  readonly propGroup = new THREE.Group();
  readonly depositGroup = new THREE.Group();

  private villagerRigs = new Map<string, SculptedVillagerRig>();
  private rigLastUsed = new Map<string, number>();
  private detailedIds = new Set<string>();
  private detailAccum = 99;
  private frameCounter = 0;

  private wildlifeRigs = new Map<string, WildlifeMeshRig>();
  private groundedProps: GroundedProp[] = [];
  private campfires: CampfireVisual[] = [];
  private depositMeshes = new Map<string, THREE.Mesh>();

  // Instanced crowd (body + head)
  private crowdBody: THREE.InstancedMesh;
  private crowdHead: THREE.InstancedMesh;
  private crowdDummy = new THREE.Object3D();
  private crowdColor = new THREE.Color();

  // Window lighting
  private windowMesh: THREE.InstancedMesh;
  private windowMat: THREE.MeshBasicMaterial;
  private windowAccum = 99;
  private lastWindowKey = '';

  // Chimney smoke
  private smokePuffs: SmokePuff[] = [];
  private smokeGeo = new THREE.SphereGeometry(0.22, 7, 6);
  private smokeMat = new THREE.MeshBasicMaterial({
    color: '#8E8A84',
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  private smokeAccum = 0;

  private lanternGlowMat = new THREE.MeshBasicMaterial({ color: '#F5C469' });
  private emberMat = new THREE.MeshBasicMaterial({ color: '#FF8A3A' });
  private flameMat = new THREE.MeshBasicMaterial({ color: '#FFC56A', transparent: true, opacity: 0.88 });
  private depositGeo = new THREE.BoxGeometry(0.28, 0.2, 0.28);
  private depositMats: Record<ResourceKind, THREE.Material>;

  private lastPropTerrainVersion = -1;

  constructor() {
    this.group.add(this.propGroup);
    this.group.add(this.depositGroup);

    const g = getSharedCharacterGeometries();
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    this.crowdBody = new THREE.InstancedMesh(g.tunicTorso, bodyMat, MAX_CROWD);
    this.crowdBody.count = 0;
    this.crowdBody.castShadow = true;
    this.crowdBody.frustumCulled = false;
    const headMat = new THREE.MeshStandardMaterial({ roughness: 0.75 });
    this.crowdHead = new THREE.InstancedMesh(g.head, headMat, MAX_CROWD);
    this.crowdHead.count = 0;
    this.crowdHead.frustumCulled = false;
    // Prime instanceColor buffers
    this.crowdBody.setColorAt(0, new THREE.Color('#ffffff'));
    this.crowdHead.setColorAt(0, new THREE.Color('#ffffff'));
    this.group.add(this.crowdBody, this.crowdHead);

    const winGeo = new THREE.PlaneGeometry(VOXEL_SCALE * 0.62, VOXEL_SCALE * 0.78);
    this.windowMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.windowMesh = new THREE.InstancedMesh(winGeo, this.windowMat, MAX_WINDOWS);
    this.windowMesh.count = 0;
    this.windowMesh.frustumCulled = false;
    this.windowMesh.setColorAt(0, new THREE.Color('#ffffff'));
    this.group.add(this.windowMesh);

    this.depositMats = {
      wood: new THREE.MeshStandardMaterial({ color: '#8E6642', roughness: 0.86 }),
      stone: new THREE.MeshStandardMaterial({ color: '#878076', roughness: 0.9 }),
      food: new THREE.MeshStandardMaterial({ color: '#C9A758', roughness: 0.85 }),
      clay: CARGO_MATERIALS.clay,
      bricks: CARGO_MATERIALS.bricks,
      ore: CARGO_MATERIALS.ore,
      metal: CARGO_MATERIALS.metal,
      fuel: CARGO_MATERIALS.fuel,
      machinery: CARGO_MATERIALS.machinery,
      electronics: CARGO_MATERIALS.electronics,
    };
  }

  rebuildForWorld(civ: CivilizationSystem, meta: GeneratedWorldResult, world: VoxelWorld): void {
    for (const rig of this.villagerRigs.values()) this.disposeRig(rig);
    this.villagerRigs.clear();
    this.rigLastUsed.clear();
    this.detailedIds.clear();
    this.detailAccum = 99;
    for (const rig of this.wildlifeRigs.values()) this.group.remove(rig.root);
    this.wildlifeRigs.clear();
    for (const m of this.depositMeshes.values()) this.depositGroup.remove(m);
    this.depositMeshes.clear();
    for (const p of this.smokePuffs) this.group.remove(p.mesh);
    this.smokePuffs = [];

    while (this.propGroup.children.length > 0) {
      this.propGroup.remove(this.propGroup.children[0]);
    }
    this.groundedProps = [];
    this.campfires = [];
    this.lastPropTerrainVersion = -1;
    this.lastWindowKey = '';
    this.windowAccum = 99;

    for (const w of civ.wildlife) {
      const rig = this.createWildlifeRig(w.species, w.color);
      this.wildlifeRigs.set(w.id, rig);
      this.group.add(rig.root);
    }

    this.buildProps(meta, world);
  }

  private disposeRig(rig: SculptedVillagerRig): void {
    this.group.remove(rig.root);
    for (const m of rig.ownedMaterials) m.dispose();
  }

  private createWildlifeRig(species: 'rabbit' | 'bird', color: string): WildlifeMeshRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.82 });

    if (species === 'rabbit') {
      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.098, 12, 10), mat);
      torso.scale.set(0.85, 0.78, 1.18);
      torso.position.y = 0.092;
      torso.castShadow = true;
      body.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), mat);
      head.position.set(0, 0.152, 0.095);
      body.add(head);

      const earGeo = new THREE.CapsuleGeometry(0.017, 0.068, 4, 6);
      const earL = new THREE.Mesh(earGeo, mat);
      earL.position.set(-0.028, 0.235, 0.085);
      earL.rotation.z = 0.15;
      const earR = new THREE.Mesh(earGeo, mat);
      earR.position.set(0.028, 0.235, 0.085);
      earR.rotation.z = -0.15;
      body.add(earL, earR);

      const tail = new THREE.Mesh(
        new THREE.SphereGeometry(0.034, 8, 8),
        new THREE.MeshStandardMaterial({ color: '#F0ECE3', roughness: 0.9 })
      );
      tail.position.set(0, 0.092, -0.115);
      body.add(tail);

      return { root, body };
    }
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), mat);
    torso.scale.set(0.82, 0.78, 1.25);
    torso.position.y = 0.088;
    body.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), mat);
    head.position.set(0, 0.138, 0.078);
    body.add(head);

    const beak = new THREE.Mesh(
      new THREE.ConeGeometry(0.018, 0.052, 6),
      new THREE.MeshStandardMaterial({ color: '#D49A4A', roughness: 0.7 })
    );
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, 0.132, 0.128);
    body.add(beak);

    const wingGeo = new THREE.BoxGeometry(0.115, 0.015, 0.072);
    const leftWing = new THREE.Mesh(wingGeo, mat);
    leftWing.position.set(-0.082, 0.102, 0);
    const rightWing = new THREE.Mesh(wingGeo, mat);
    rightWing.position.set(0.082, 0.102, 0);
    body.add(leftWing, rightWing);

    return { root, body, leftWing, rightWing };
  }

  private buildProps(meta: GeneratedWorldResult, world: VoxelWorld): void {
    const halfX = world.sizeX * 0.5;
    const halfZ = world.sizeZ * 0.5;

    const woodMat = new THREE.MeshStandardMaterial({ color: '#7D5B3E', roughness: 0.88 });
    const barrelMat = new THREE.MeshStandardMaterial({ color: '#6E5038', roughness: 0.86 });
    const postMat = new THREE.MeshStandardMaterial({ color: '#4A3B31', roughness: 0.9 });
    const reedMat = new THREE.MeshStandardMaterial({ color: '#6F8957', roughness: 0.9 });
    const pebbleMat = new THREE.MeshStandardMaterial({ color: '#8A8276', roughness: 0.92 });
    const ringStoneMat = new THREE.MeshStandardMaterial({ color: '#6F6A62', roughness: 0.95 });
    const charMat = new THREE.MeshStandardMaterial({ color: '#3B2A20', roughness: 0.95 });

    const crateGeo = new THREE.BoxGeometry(0.24, 0.22, 0.24);
    const barrelGeo = new THREE.CylinderGeometry(0.11, 0.1, 0.26, 9);
    const postGeo = new THREE.CylinderGeometry(0.03, 0.035, 0.58, 6);
    const lanternHeadGeo = new THREE.BoxGeometry(0.11, 0.13, 0.11);
    const reedGeo = new THREE.CylinderGeometry(0.014, 0.022, 0.42, 5);
    const rockGeo = new THREE.DodecahedronGeometry(0.15, 0);
    const ringStoneGeo = new THREE.DodecahedronGeometry(0.075, 0);
    const logGeo = new THREE.CylinderGeometry(0.035, 0.04, 0.36, 7);
    const emberGeo = new THREE.SphereGeometry(0.11, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const flameGeo = new THREE.ConeGeometry(0.075, 0.26, 7);

    for (let i = 0; i < meta.propAnchors.length; i++) {
      const a = meta.propAnchors[i];
      const wx = (a.x + 0.5 - halfX) * VOXEL_SCALE;
      const wy = a.y * VOXEL_SCALE;
      const wz = (a.z + 0.5 - halfZ) * VOXEL_SCALE;
      let obj: THREE.Object3D;
      let yOffset = 0;
      let campfire: Omit<CampfireVisual, 'prop'> | null = null;

      if (a.kind === 'crate') {
        const m = new THREE.Mesh(crateGeo, woodMat);
        m.rotation.y = (i * 0.7) % Math.PI;
        m.castShadow = true;
        obj = m;
        yOffset = 0.11;
      } else if (a.kind === 'barrel') {
        const m = new THREE.Mesh(barrelGeo, barrelMat);
        m.castShadow = true;
        obj = m;
        yOffset = 0.13;
      } else if (a.kind === 'lantern') {
        const g = new THREE.Group();
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.y = 0.29;
        const lamp = new THREE.Mesh(lanternHeadGeo, this.lanternGlowMat);
        lamp.position.y = 0.62;
        g.add(post, lamp);
        obj = g;
      } else if (a.kind === 'reed') {
        const cluster = new THREE.Group();
        for (let r = 0; r < 3; r++) {
          const blade = new THREE.Mesh(reedGeo, reedMat);
          blade.position.set((r - 1) * 0.06, 0.19, (r % 2) * 0.05);
          blade.rotation.z = (r - 1) * 0.12;
          cluster.add(blade);
        }
        obj = cluster;
      } else if (a.kind === 'campfire') {
        // Founders' Hearth campfire: stone ring, crossed logs, glowing embers, flickering flames & warm light
        const g = new THREE.Group();
        for (let s = 0; s < 9; s++) {
          const ang = (s / 9) * Math.PI * 2;
          const st = new THREE.Mesh(ringStoneGeo, ringStoneMat);
          st.position.set(Math.cos(ang) * 0.24, 0.04, Math.sin(ang) * 0.24);
          st.rotation.set(s * 0.7, s * 1.3, 0);
          st.castShadow = true;
          g.add(st);
        }
        for (let l = 0; l < 3; l++) {
          const log = new THREE.Mesh(logGeo, charMat);
          log.rotation.z = Math.PI / 2 - 0.28;
          log.rotation.y = (l / 3) * Math.PI;
          log.position.y = 0.07;
          g.add(log);
        }
        const ember = new THREE.Mesh(emberGeo, this.emberMat);
        ember.position.y = 0.02;
        g.add(ember);
        const flames: THREE.Mesh[] = [];
        for (let f = 0; f < 3; f++) {
          const fl = new THREE.Mesh(flameGeo, this.flameMat);
          fl.position.set((f - 1) * 0.05, 0.17, (f % 2) * 0.04 - 0.02);
          g.add(fl);
          flames.push(fl);
        }
        const light = new THREE.PointLight('#FF9F4A', 1.2, 9, 1.6);
        light.position.y = 0.45;
        g.add(light);
        obj = g;
        campfire = { group: g, flames, light };
      } else {
        const m = new THREE.Mesh(rockGeo, pebbleMat);
        m.scale.set(1.1, 0.65, 0.9);
        m.rotation.set(0.2, i * 1.3, 0.1);
        obj = m;
        yOffset = 0.06;
      }

      obj.position.set(wx, wy + yOffset, wz);
      this.propGroup.add(obj);
      const prop: GroundedProp = {
        mesh: obj,
        vx: a.x,
        vz: a.z,
        yOffset,
        kind: a.kind,
        phase: i * 1.17,
        alive: true,
      };
      this.groundedProps.push(prop);
      if (campfire) this.campfires.push({ ...campfire, prop });
    }
  }

  /** Chooses which living outdoor citizens deserve full articulated rigs (selected, founders, active workers, nearest to hearth). */
  private recomputeDetailedSet(civ: CivilizationSystem, selectedId: string | null): void {
    const candidates: Array<{ v: VillagerData; score: number }> = [];
    for (const v of civ.villagers) {
      if (v.status === 'deceased' || v.insideStructureId) continue;
      let score = 0;
      if (v.id === selectedId) score += 10000;
      if (v.isFounder) score += 400;
      if (v.simLod === 'high') score += 200;
      if (v.activity === 'evacuating' || v.activity === 'startled') score += 300;
      if (v.actionPhase === 'performing') score += 60;
      if (v.carryingKind !== 'none') score += 40;
      score -= Math.hypot(v.x - civ.villageCenter.x, v.z - civ.villageCenter.z) * 0.5;
      candidates.push({ v, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    this.detailedIds.clear();
    for (let i = 0; i < Math.min(MAX_DETAILED_RIGS, candidates.length); i++) {
      this.detailedIds.add(candidates[i].v.id);
    }
  }

  private ensureRig(v: VillagerData): SculptedVillagerRig {
    let rig = this.villagerRigs.get(v.id);
    const sig = appearanceSignature(v.appearance, v.role);
    if (rig && rig.signature !== sig) {
      // Attire/hair evolved (came of age, elder silvering, new era clothing) — rebuild sculpted rig
      this.disposeRig(rig);
      this.villagerRigs.delete(v.id);
      rig = undefined;
    }
    if (!rig) {
      rig = createSculptedVillagerRig(v.appearance, v.role);
      this.villagerRigs.set(v.id, rig);
      this.group.add(rig.root);
    }
    this.rigLastUsed.set(v.id, this.frameCounter);
    return rig;
  }

  private evictStaleRigs(civ: CivilizationSystem): void {
    const aliveIds = new Set<string>();
    for (const v of civ.villagers) if (v.status !== 'deceased') aliveIds.add(v.id);
    for (const [id, rig] of this.villagerRigs) {
      if (!aliveIds.has(id)) {
        this.disposeRig(rig);
        this.villagerRigs.delete(id);
        this.rigLastUsed.delete(id);
      }
    }
    if (this.villagerRigs.size > MAX_RIG_CACHE) {
      const stale = Array.from(this.villagerRigs.keys())
        .filter((id) => !this.detailedIds.has(id))
        .sort((a, b) => (this.rigLastUsed.get(a) ?? 0) - (this.rigLastUsed.get(b) ?? 0));
      while (this.villagerRigs.size > MAX_RIG_CACHE && stale.length > 0) {
        const id = stale.shift()!;
        const rig = this.villagerRigs.get(id);
        if (rig) this.disposeRig(rig);
        this.villagerRigs.delete(id);
        this.rigLastUsed.delete(id);
      }
    }
  }

  update(
    civ: CivilizationSystem,
    world: VoxelWorld,
    fluids: FluidHeatSystem,
    selection: SelectionTarget | null,
    timeSec: number,
    realDt: number,
    nightFactor: number,
    interpAlpha: number
  ): void {
    this.frameCounter++;
    const halfX = world.sizeX * 0.5;
    const halfZ = world.sizeZ * 0.5;
    const blend = Math.min(1, realDt * 14);
    const selectedId = selection?.kind === 'villager' ? selection.id ?? null : null;

    this.detailAccum += realDt;
    if (this.detailAccum >= 0.3) {
      this.detailAccum = 0;
      this.recomputeDetailedSet(civ, selectedId);
      this.evictStaleRigs(civ);
    }
    if (selectedId && !this.detailedIds.has(selectedId)) this.detailedIds.add(selectedId);

    // Hide all rigs first; visible ones are re-enabled below
    for (const rig of this.villagerRigs.values()) rig.root.visible = false;

    let crowdCount = 0;

    for (const v of civ.villagers) {
      if (v.status === 'deceased' || v.insideStructureId) continue;

      const ix = v.prevX + (v.x - v.prevX) * interpAlpha;
      const iy = v.prevY + (v.y - v.prevY) * interpAlpha;
      const iz = v.prevZ + (v.z - v.prevZ) * interpAlpha;
      const stageScale = getLifeStageScale(v.ageYears, v.lifeStage);

      if (!this.detailedIds.has(v.id)) {
        // Lightweight instanced figurine for distant/background citizens
        if (crowdCount >= MAX_CROWD) continue;
        const moving = v.speed > 0.25 && v.actionPhase === 'navigating';
        const bob = moving ? Math.abs(Math.sin(v.animPhase)) * 0.03 : Math.sin(v.animPhase * 0.9) * 0.006;
        const s = 1.18 * v.appearance.heightScale * stageScale;
        const wx = (ix - halfX) * VOXEL_SCALE;
        const wy = iy * VOXEL_SCALE;
        const wz = (iz - halfZ) * VOXEL_SCALE;

        this.crowdDummy.position.set(wx, wy + (0.43 + bob) * s, wz);
        this.crowdDummy.rotation.set(0, v.facing, 0);
        this.crowdDummy.scale.set(s * v.appearance.buildWidth, s * 1.35, s * v.appearance.buildWidth);
        this.crowdDummy.updateMatrix();
        this.crowdBody.setMatrixAt(crowdCount, this.crowdDummy.matrix);
        this.crowdColor.set(v.appearance.tunicColor);
        this.crowdBody.setColorAt(crowdCount, this.crowdColor);

        const headScale = v.lifeStage === 'infant' || v.lifeStage === 'child' ? 1.25 : 1.0;
        this.crowdDummy.position.set(wx, wy + (0.76 + bob) * s, wz);
        this.crowdDummy.scale.set(s * headScale, s * headScale, s * headScale);
        this.crowdDummy.updateMatrix();
        this.crowdHead.setMatrixAt(crowdCount, this.crowdDummy.matrix);
        this.crowdColor.set(v.appearance.skinColor);
        this.crowdHead.setColorAt(crowdCount, this.crowdColor);
        crowdCount++;
        continue;
      }

      const rig = this.ensureRig(v);
      rig.root.visible = true;
      rig.root.position.set((ix - halfX) * VOXEL_SCALE, iy * VOXEL_SCALE, (iz - halfZ) * VOXEL_SCALE);
      rig.root.scale.set(rig.baseScaleXZ * stageScale, rig.baseScaleY * stageScale, rig.baseScaleXZ * stageScale);
      rig.hips.rotation.y = v.facing;
      const youngHead = v.lifeStage === 'infant' ? 1.32 : v.lifeStage === 'child' ? 1.2 : v.lifeStage === 'adolescent' ? 1.06 : 1.0;
      rig.head.scale.setScalar(youngHead);

      this.animateRig(rig, v, blend);
      rig.selectRing.visible = v.id === selectedId;
    }

    this.crowdBody.count = crowdCount;
    this.crowdHead.count = crowdCount;
    if (crowdCount > 0) {
      this.crowdBody.instanceMatrix.needsUpdate = true;
      this.crowdHead.instanceMatrix.needsUpdate = true;
      if (this.crowdBody.instanceColor) this.crowdBody.instanceColor.needsUpdate = true;
      if (this.crowdHead.instanceColor) this.crowdHead.instanceColor.needsUpdate = true;
    }

    // 2. Interpolated wildlife
    for (const w of civ.wildlife) {
      const rig = this.wildlifeRigs.get(w.id);
      if (!rig) continue;
      if (!w.alive) {
        rig.root.visible = false;
        continue;
      }
      rig.root.visible = true;
      const wx = w.prevX + (w.x - w.prevX) * interpAlpha;
      const wy = w.prevY + (w.y - w.prevY) * interpAlpha;
      const wz = w.prevZ + (w.z - w.prevZ) * interpAlpha;
      const hop =
        w.state === 'move' || w.state === 'flee'
          ? Math.abs(Math.sin(w.animPhase)) * (w.species === 'rabbit' ? 0.11 : 0.05)
          : 0;
      rig.root.position.set((wx - halfX) * VOXEL_SCALE, wy * VOXEL_SCALE + hop, (wz - halfZ) * VOXEL_SCALE);
      rig.body.rotation.y = Math.atan2(w.vx, w.vz) || w.facing;
      if (w.species === 'bird' && rig.leftWing && rig.rightWing) {
        const flap =
          w.state === 'fly' || w.state === 'flee'
            ? Math.sin(w.animPhase * 2.1) * 0.85
            : w.state === 'move'
            ? Math.sin(w.animPhase * 1.4) * 0.35
            : 0.08;
        rig.leftWing.rotation.z = flap;
        rig.rightWing.rotation.z = -flap;
      }
    }

    // 3. Re-ground or remove props whenever terrain changes so no prop floats in midair
    if (world.terrainVersion !== this.lastPropTerrainVersion) {
      this.lastPropTerrainVersion = world.terrainVersion;
      for (const p of this.groundedProps) {
        if (!p.alive) continue;
        const surfY = world.getSurfaceHeight(p.vx, p.vz);
        const lava = fluids.getLavaAt(p.vx, p.vz);
        const water = fluids.getWaterAt(p.vx, p.vz);
        if (surfY <= 4 || lava > 0.04 || (p.kind !== 'reed' && water > 1.0)) {
          p.alive = false;
          p.mesh.visible = false;
        } else {
          p.mesh.position.y = surfY * VOXEL_SCALE + p.yOffset;
        }
      }
    }

    for (const p of this.groundedProps) {
      if (!p.alive || p.kind !== 'reed') continue;
      p.mesh.rotation.z = Math.sin(timeSec * 1.6 + p.phase) * 0.09;
      p.mesh.rotation.x = Math.cos(timeSec * 1.2 + p.phase) * 0.05;
    }

    // Campfire flicker (extinguished if drowned/destroyed)
    for (const cf of this.campfires) {
      if (!cf.prop.alive) {
        cf.light.intensity = 0;
        continue;
      }
      const flick = 0.82 + Math.sin(timeSec * 13.1) * 0.1 + Math.sin(timeSec * 7.3 + 1.2) * 0.08;
      cf.light.intensity = (0.5 + nightFactor * 2.2) * flick;
      for (let i = 0; i < cf.flames.length; i++) {
        const fl = cf.flames[i];
        const s = 0.85 + Math.sin(timeSec * (9 + i * 2.3) + i) * 0.2;
        fl.scale.set(1, s, 1);
        fl.rotation.z = Math.sin(timeSec * 5 + i) * 0.12;
      }
    }

    // 4. Physical SalvageDeposit meshes
    const activeDepIds = new Set<string>();
    for (const d of civ.deposits) {
      if (d.amount <= 0) continue;
      activeDepIds.add(d.id);
      let m = this.depositMeshes.get(d.id);
      if (!m) {
        m = new THREE.Mesh(this.depositGeo, this.depositMats[d.kind] ?? this.depositMats.wood);
        m.castShadow = true;
        this.depositGroup.add(m);
        this.depositMeshes.set(d.id, m);
      }
      const gy = world.getGroundHeight(d.x, d.z);
      m.position.set((d.x - halfX) * VOXEL_SCALE, gy * VOXEL_SCALE + 0.1, (d.z - halfZ) * VOXEL_SCALE);
    }
    for (const [id, mesh] of this.depositMeshes) {
      if (!activeDepIds.has(id)) {
        this.depositGroup.remove(mesh);
        this.depositMeshes.delete(id);
      }
    }

    // 5. Power-aware window lighting
    this.windowMat.opacity = Math.max(0, Math.min(0.95, (nightFactor - 0.12) * 1.25));
    this.windowAccum += realDt;
    if (this.windowAccum >= 0.6) {
      this.windowAccum = 0;
      this.rebuildWindows(civ, world, nightFactor);
    }

    // 6. Chimney smoke from genuinely producing facilities
    this.stepSmoke(civ, realDt, halfX, halfZ);

    const lCol = nightFactor > 0.2 ? 1.0 : 0.78;
    this.lanternGlowMat.color.setRGB(0.96 * lCol, 0.78 * lCol, 0.42 * lCol);
  }

  private animateRig(rig: SculptedVillagerRig, v: VillagerData, blend: number): void {
    const moving = v.speed > 0.25 && v.actionPhase === 'navigating' && v.grounded;
    const running = moving && v.activity === 'evacuating';
    const elder = v.lifeStage === 'elder';
    const fatigued = (v.energy < 22 || v.injured || elder) && !running;
    const wading = moving && v.inWaterDepth > 0.35;
    const p = v.animPhase;

    let hipsY = 0.305;
    let torsoX = 0;
    let torsoY = 0;
    let torsoZ = 0;
    let headX = 0;
    let headY = 0;
    let lHipX = 0;
    let rHipX = 0;
    let lKneeX = 0;
    let rKneeX = 0;
    let lShX = 0;
    let lShZ = 0;
    let rShX = 0;
    let rShZ = 0;
    let lElbX = 0;
    let rElbX = 0;
    let showTool = false;

    if (!v.grounded) {
      torsoX = -0.18;
      lShX = -2.2;
      rShX = -2.2;
      lShZ = -0.45;
      rShZ = 0.45;
      lHipX = -0.35 + Math.sin(p * 2.5) * 0.35;
      rHipX = -0.35 - Math.sin(p * 2.5) * 0.35;
      lKneeX = 0.65;
      rKneeX = 0.65;
    } else if (v.activity === 'startled') {
      hipsY = 0.305 + Math.abs(Math.sin(p * 1.4)) * 0.08;
      torsoX = -0.14;
      lShX = -1.35;
      lShZ = -0.35;
      rShX = -1.35;
      rShZ = 0.35;
      lElbX = -0.8;
      rElbX = -0.8;
      headY = Math.sin(p * 2.5) * 0.45;
    } else if (v.activity === 'trapped') {
      torsoX = 0.08;
      lShX = -0.75;
      lShZ = -0.2;
      rShX = -0.75;
      rShZ = 0.2;
      lElbX = -0.9;
      rElbX = -0.9;
      headY = Math.sin(p * 1.8) * 0.65;
    } else if (moving) {
      const stride = Math.sin(p);
      const opp = Math.sin(p + Math.PI);
      const legAmp = running ? 0.78 : wading ? 0.65 : fatigued ? 0.36 : 0.54;
      hipsY = 0.305 + Math.abs(Math.cos(p)) * (running ? 0.055 : 0.025);
      torsoX = running ? 0.22 : fatigued ? 0.14 : 0.05;
      torsoZ = stride * (running ? 0.06 : 0.03);
      lHipX = stride * legAmp;
      rHipX = opp * legAmp;
      lKneeX = Math.max(0, -Math.cos(p)) * (running ? 0.95 : wading ? 1.05 : 0.55);
      rKneeX = Math.max(0, Math.cos(p)) * (running ? 0.95 : wading ? 1.05 : 0.55);
      if (v.carryingKind === 'none') {
        const armAmp = running ? 0.85 : elder ? 0.28 : 0.48;
        lShX = opp * armAmp;
        rShX = stride * armAmp;
        lElbX = running ? -0.95 : -0.35;
        rElbX = running ? -0.95 : -0.35;
      }
    } else if (v.actionPhase === 'performing') {
      showTool = v.activeToolVisual !== 'none';
      switch (v.activity) {
        case 'farming':
        case 'planting':
        case 'harvesting':
        case 'foraging_berries': {
          const swing = Math.sin(p * 2.2);
          torsoX = 0.32 + swing * 0.12;
          rShX = -0.85 + swing * 0.55;
          rElbX = -0.55;
          lShX = -0.55 + swing * 0.25;
          lElbX = -0.5;
          break;
        }
        case 'building':
        case 'repairing':
        case 'crafting': {
          const strike = Math.sin(p * 3.0);
          torsoX = 0.12 + Math.max(0, strike) * 0.08;
          rShX = -1.25 + strike * 0.72;
          rElbX = -0.65;
          lShX = -0.55;
          lElbX = -0.7;
          break;
        }
        case 'gathering_wood':
        case 'gathering_stone':
        case 'gathering_clay':
        case 'mining_ore':
        case 'mining_fuel': {
          const chop = Math.sin(p * 2.6);
          torsoY = chop * 0.24;
          rShX = -1.05 + chop * 0.65;
          rShZ = 0.25;
          rElbX = -0.5;
          lShX = -0.9 + chop * 0.45;
          lShZ = -0.2;
          lElbX = -0.5;
          break;
        }
        case 'salvaging':
        case 'healing': {
          hipsY = 0.22;
          lHipX = -0.85;
          lKneeX = 1.25;
          rHipX = -0.65;
          rKneeX = 1.05;
          torsoX = 0.42;
          const pry = Math.sin(p * (v.activity === 'healing' ? 1.2 : 2.4)) * 0.3;
          lShX = -0.9 + pry;
          rShX = -0.9 - pry;
          lElbX = -0.55;
          rElbX = -0.55;
          break;
        }
        case 'researching':
        case 'studying': {
          // Reading / writing posture: head bowed, forearms forward holding a tablet or scroll
          torsoX = 0.16;
          headX = 0.32 + Math.sin(p * 0.7) * 0.05;
          lShX = -0.7;
          rShX = -0.7 + Math.sin(p * 1.8) * 0.08;
          lElbX = -1.05;
          rElbX = -1.05;
          break;
        }
        case 'seeking_water':
        case 'eating': {
          const sip = Math.sin(p * 2.0);
          torsoX = v.activity === 'seeking_water' ? 0.36 : 0.06;
          rShX = -1.05 + sip * 0.22;
          rElbX = -1.15;
          headX = 0.14 + sip * 0.08;
          break;
        }
        case 'resting': {
          hipsY = 0.19;
          lHipX = -1.1;
          lKneeX = 1.35;
          rHipX = -1.1;
          rKneeX = 1.35;
          torsoX = 0.08;
          lShX = -0.35;
          rShX = -0.35;
          headX = 0.12 + Math.sin(p * 0.8) * 0.04;
          break;
        }
        case 'socializing':
        case 'regrouping':
        case 'caring': {
          const gWave = Math.sin(p * 2.2);
          headX = Math.sin(p * 1.4) * 0.12;
          headY = Math.cos(p * 0.9) * 0.18;
          rShX = -0.55 + gWave * 0.22;
          rElbX = -0.75;
          lShX = -0.25;
          lElbX = -0.45;
          break;
        }
        default: {
          hipsY = 0.305 + Math.sin(p * 0.9) * 0.008;
          torsoZ = Math.sin(p * 0.5) * 0.03;
          headY = Math.sin(p * 0.65) * 0.3;
          break;
        }
      }
    } else {
      hipsY = 0.305 + Math.sin(p * 0.9) * 0.008;
      torsoZ = Math.sin(p * 0.5) * 0.025;
      headY = Math.sin(p * 0.65) * 0.32;
    }

    // Elders carry a gentle stoop through every pose
    if (elder) torsoX += 0.14;

    const showCarry = v.carryingKind !== 'none' && v.carryingAmount > 0 && !showTool;
    if (showCarry) {
      lShX = -0.92;
      lShZ = 0.14;
      rShX = -0.92;
      rShZ = -0.14;
      lElbX = -0.65;
      rElbX = -0.65;
    }

    rig.hips.position.y = lerpAngle(rig.hips.position.y, hipsY, blend);
    rig.torso.rotation.x = lerpAngle(rig.torso.rotation.x, torsoX, blend);
    rig.torso.rotation.y = lerpAngle(rig.torso.rotation.y, torsoY, blend);
    rig.torso.rotation.z = lerpAngle(rig.torso.rotation.z, torsoZ, blend);
    rig.head.rotation.x = lerpAngle(rig.head.rotation.x, headX, blend);
    rig.head.rotation.y = lerpAngle(rig.head.rotation.y, headY, blend);
    rig.leftHip.rotation.x = lerpAngle(rig.leftHip.rotation.x, lHipX, blend);
    rig.rightHip.rotation.x = lerpAngle(rig.rightHip.rotation.x, rHipX, blend);
    rig.leftKnee.rotation.x = lerpAngle(rig.leftKnee.rotation.x, lKneeX, blend);
    rig.rightKnee.rotation.x = lerpAngle(rig.rightKnee.rotation.x, rKneeX, blend);
    rig.leftShoulder.rotation.x = lerpAngle(rig.leftShoulder.rotation.x, lShX, blend);
    rig.leftShoulder.rotation.z = lerpAngle(rig.leftShoulder.rotation.z, lShZ, blend);
    rig.rightShoulder.rotation.x = lerpAngle(rig.rightShoulder.rotation.x, rShX, blend);
    rig.rightShoulder.rotation.z = lerpAngle(rig.rightShoulder.rotation.z, rShZ, blend);
    rig.leftElbow.rotation.x = lerpAngle(rig.leftElbow.rotation.x, lElbX, blend);
    rig.rightElbow.rotation.x = lerpAngle(rig.rightElbow.rotation.x, rElbX, blend);

    rig.toolProp.visible = showTool;
    rig.carryGroup.visible = showCarry;
    if (showCarry) {
      const k = v.carryingKind;
      rig.carryWood.visible = k === 'wood';
      rig.carryStone.visible = k === 'stone';
      rig.carryFood.visible = k === 'food';
      const generic = k !== 'wood' && k !== 'stone' && k !== 'food';
      rig.carryCrate.visible = generic;
      if (generic && CARGO_MATERIALS[k]) rig.carryCrate.material = CARGO_MATERIALS[k];
    }
  }

  /**
   * Places small glowing window plates on intact exterior wall voxels of inhabited/civic buildings.
   * Pre-industrial homes glow by firelight; powered-era buildings stay dark when the grid fails.
   */
  private rebuildWindows(civ: CivilizationSystem, world: VoxelWorld, nightFactor: number): void {
    const lit: StructureData[] = [];
    for (const s of civ.structures) {
      if (NO_WINDOW_KINDS.has(s.kind)) continue;
      if (s.state !== 'intact' && s.state !== 'damaged') continue;
      if (s.powerDemand > 0 && !s.powered) continue;
      lit.push(s);
    }
    const key = `${nightFactor > 0.12 ? 1 : 0}|${world.terrainVersion}|${lit.map((s) => s.id + s.state).join(',')}`;
    if (key === this.lastWindowKey) return;
    this.lastWindowKey = key;

    if (nightFactor <= 0.12) {
      this.windowMesh.count = 0;
      return;
    }

    const halfX = world.sizeX * 0.5;
    const halfZ = world.sizeZ * 0.5;
    let count = 0;
    const dummy = this.crowdDummy;
    const col = new THREE.Color();

    const placeIfWall = (vx: number, vy: number, vz: number, nx: number, nz: number) => {
      if (count >= MAX_WINDOWS) return;
      if (!isBuildingMaterial(world.get(vx, vy, vz))) return;
      // Outer face must be open air so the plate is genuinely on an exterior wall
      if (world.get(vx + nx, vy, vz + nz) !== 0) return;
      dummy.position.set(
        (vx + 0.5 + nx * 0.52 - halfX) * VOXEL_SCALE,
        (vy + 0.5) * VOXEL_SCALE,
        (vz + 0.5 + nz * 0.52 - halfZ) * VOXEL_SCALE
      );
      dummy.rotation.set(0, nx !== 0 ? Math.PI / 2 : 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.windowMesh.setMatrixAt(count, dummy.matrix);
      this.windowMesh.setColorAt(count, col);
      count++;
    };

    for (const s of lit) {
      col.copy(windowColorForEra(s.era));
      const floorStep = s.maxY - s.minY > 12 ? 3 : 2;
      for (let y = s.minY + 1; y < s.maxY - 1; y += floorStep) {
        for (let x = s.minX + 1; x < s.maxX; x += 2) {
          placeIfWall(x, y, s.minZ, 0, -1);
          placeIfWall(x, y, s.maxZ, 0, 1);
        }
        for (let z = s.minZ + 1; z < s.maxZ; z += 2) {
          placeIfWall(s.minX, y, z, -1, 0);
          placeIfWall(s.maxX, y, z, 1, 0);
        }
      }
    }
    this.windowMesh.count = count;
    this.windowMesh.instanceMatrix.needsUpdate = true;
    if (this.windowMesh.instanceColor) this.windowMesh.instanceColor.needsUpdate = true;
  }

  private stepSmoke(civ: CivilizationSystem, realDt: number, halfX: number, halfZ: number): void {
    this.smokeAccum += realDt;
    if (this.smokeAccum >= 0.35) {
      this.smokeAccum = 0;
      for (const s of civ.structures) {
        if (!SMOKE_KINDS.has(s.kind) || s.state !== 'intact' || !s.activeRecipeId) continue;
        if (this.smokePuffs.length >= 90) break;
        const mesh = new THREE.Mesh(this.smokeGeo, this.smokeMat);
        const chimX = s.minX + (s.maxX - s.minX) * 0.75;
        const chimZ = s.minZ + (s.maxZ - s.minZ) * 0.3;
        mesh.position.set((chimX - halfX) * VOXEL_SCALE, (s.maxY + 1.2) * VOXEL_SCALE, (chimZ - halfZ) * VOXEL_SCALE);
        const base = s.kind === 'power_plant' || s.kind === 'factory' ? 1.0 : 0.6;
        mesh.scale.setScalar(base * 0.6);
        this.group.add(mesh);
        this.smokePuffs.push({
          mesh,
          life: 0,
          maxLife: 3.2,
          vx: 0.18 + Math.sin(s.centerX) * 0.05,
          vy: 0.55,
          vz: 0.08,
          baseScale: base,
        });
      }
    }
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const p = this.smokePuffs[i];
      p.life += realDt;
      if (p.life >= p.maxLife) {
        this.group.remove(p.mesh);
        this.smokePuffs.splice(i, 1);
        continue;
      }
      const t = p.life / p.maxLife;
      p.mesh.position.x += p.vx * realDt;
      p.mesh.position.y += p.vy * realDt * (1 - t * 0.5);
      p.mesh.position.z += p.vz * realDt;
      p.mesh.scale.setScalar(p.baseScale * (0.6 + t * 1.6));
    }
    this.smokeMat.opacity = 0.42;
  }

  dispose(): void {
    for (const rig of this.villagerRigs.values()) this.disposeRig(rig);
    this.lanternGlowMat.dispose();
    this.emberMat.dispose();
    this.flameMat.dispose();
    this.windowMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.depositGeo.dispose();
    this.crowdBody.dispose();
    this.crowdHead.dispose();
    this.windowMesh.dispose();
  }
}
