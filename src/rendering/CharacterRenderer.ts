import * as THREE from 'three';
import type { CivilizationSystem } from '@/civilization/civilization';
import type { SelectionTarget } from '@/core/types';
import type { FluidHeatSystem } from '@/simulation/fluids';
import type { GeneratedWorldResult } from '@/world/generator';
import { VOXEL_SCALE, VoxelWorld } from '@/world/VoxelWorld';
import { createSculptedVillagerRig, type SculptedVillagerRig } from './CharacterMesher';

interface WildlifeMeshRig {
  root: THREE.Group;
  body: THREE.Group;
  leftWing?: THREE.Mesh;
  rightWing?: THREE.Mesh;
}

interface GroundedProp {
  mesh: THREE.Object3D;
  vx: number;
  vz: number;
  yOffset: number;
  kind: 'crate' | 'barrel' | 'lantern' | 'reed' | 'rock';
  phase: number;
  alive: boolean;
}

function lerpAngle(cur: number, target: number, t: number): number {
  return cur + (target - cur) * t;
}

/**
 * Renders sculpted articulated villagers with:
 * - Smooth high-FPS render-frame interpolation between fixed 20Hz simulation ticks.
 * - True continuous joint animation blending (no abrupt pose resets!).
 * - Activity-driven work tools & falling/wading/carrying/social poses.
 * - Physically grounded props that drop or clear when terrain underneath is destroyed!
 * - Visible physical SalvageDeposit supply crates/bundles in the world.
 */
export class CharacterRenderer {
  readonly group = new THREE.Group();
  readonly propGroup = new THREE.Group();
  readonly depositGroup = new THREE.Group();

  private villagerRigs = new Map<string, SculptedVillagerRig>();
  private wildlifeRigs = new Map<string, WildlifeMeshRig>();
  private groundedProps: GroundedProp[] = [];
  private cottageGlows: Array<{ structureId: string; mesh: THREE.Mesh }> = [];
  private depositMeshes = new Map<string, THREE.Mesh>();

  private lanternGlowMat = new THREE.MeshBasicMaterial({ color: '#F5C469' });
  private windowGlowMat = new THREE.MeshBasicMaterial({
    color: '#F4BE63',
    transparent: true,
    opacity: 0,
  });
  private depositGeo = new THREE.BoxGeometry(0.28, 0.20, 0.28);
  private depWoodMat = new THREE.MeshStandardMaterial({ color: '#8E6642', roughness: 0.86 });
  private depStoneMat = new THREE.MeshStandardMaterial({ color: '#878076', roughness: 0.90 });
  private depFoodMat = new THREE.MeshStandardMaterial({ color: '#C9A758', roughness: 0.85 });

  private lastPropTerrainVersion = -1;

  constructor() {
    this.group.add(this.propGroup);
    this.group.add(this.depositGroup);
  }

  rebuildForWorld(civ: CivilizationSystem, meta: GeneratedWorldResult, world: VoxelWorld): void {
    for (const rig of this.villagerRigs.values()) this.group.remove(rig.root);
    this.villagerRigs.clear();
    for (const rig of this.wildlifeRigs.values()) this.group.remove(rig.root);
    this.wildlifeRigs.clear();
    for (const m of this.depositMeshes.values()) this.depositGroup.remove(m);
    this.depositMeshes.clear();

    while (this.propGroup.children.length > 0) {
      this.propGroup.remove(this.propGroup.children[0]);
    }
    this.groundedProps = [];
    this.cottageGlows = [];
    this.lastPropTerrainVersion = -1;

    for (const v of civ.villagers) {
      const rig = createSculptedVillagerRig(v.appearance, v.role);
      this.villagerRigs.set(v.id, rig);
      this.group.add(rig.root);
    }

    for (const w of civ.wildlife) {
      const rig = this.createWildlifeRig(w.species, w.color);
      this.wildlifeRigs.set(w.id, rig);
      this.group.add(rig.root);
    }

    this.buildProps(meta, civ, world);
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

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.070, 12, 10), mat);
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
    } else {
      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), mat);
      torso.scale.set(0.82, 0.78, 1.25);
      torso.position.y = 0.088;
      body.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.050, 10, 8), mat);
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
  }

  private buildProps(meta: GeneratedWorldResult, civ: CivilizationSystem, world: VoxelWorld): void {
    const halfX = world.sizeX * 0.5;
    const halfZ = world.sizeZ * 0.5;

    const woodMat = new THREE.MeshStandardMaterial({ color: '#7D5B3E', roughness: 0.88 });
    const barrelMat = new THREE.MeshStandardMaterial({ color: '#6E5038', roughness: 0.86 });
    const postMat = new THREE.MeshStandardMaterial({ color: '#4A3B31', roughness: 0.9 });
    const reedMat = new THREE.MeshStandardMaterial({ color: '#6F8957', roughness: 0.9 });
    const pebbleMat = new THREE.MeshStandardMaterial({ color: '#8A8276', roughness: 0.92 });

    const crateGeo = new THREE.BoxGeometry(0.24, 0.22, 0.24);
    const barrelGeo = new THREE.CylinderGeometry(0.11, 0.10, 0.26, 9);
    const postGeo = new THREE.CylinderGeometry(0.03, 0.035, 0.58, 6);
    const lanternHeadGeo = new THREE.BoxGeometry(0.11, 0.13, 0.11);
    const reedGeo = new THREE.CylinderGeometry(0.014, 0.022, 0.42, 5);
    const rockGeo = new THREE.DodecahedronGeometry(0.15, 0);

    for (let i = 0; i < meta.propAnchors.length; i++) {
      const a = meta.propAnchors[i];
      const wx = (a.x + 0.5 - halfX) * VOXEL_SCALE;
      const wy = a.y * VOXEL_SCALE;
      const wz = (a.z + 0.5 - halfZ) * VOXEL_SCALE;
      let obj: THREE.Object3D;
      let yOffset = 0;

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
      } else {
        const m = new THREE.Mesh(rockGeo, pebbleMat);
        m.scale.set(1.1, 0.65, 0.9);
        m.rotation.set(0.2, i * 1.3, 0.1);
        obj = m;
        yOffset = 0.06;
      }

      obj.position.set(wx, wy + yOffset, wz);
      this.propGroup.add(obj);
      this.groundedProps.push({
        mesh: obj,
        vx: a.x,
        vz: a.z,
        yOffset,
        kind: a.kind,
        phase: i * 1.17,
        alive: true,
      });
    }

    const glowGeo = new THREE.BoxGeometry(0.95, 0.45, 0.95);
    for (const s of civ.structures) {
      if (s.kind === 'cottage' || s.kind === 'storehouse') {
        const mesh = new THREE.Mesh(glowGeo, this.windowGlowMat);
        mesh.position.set(
          (s.centerX - halfX) * VOXEL_SCALE,
          (s.minY + 2.2) * VOXEL_SCALE,
          (s.centerZ - halfZ) * VOXEL_SCALE
        );
        this.propGroup.add(mesh);
        this.cottageGlows.push({ structureId: s.id, mesh });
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
    const halfX = world.sizeX * 0.5;
    const halfZ = world.sizeZ * 0.5;
    const blend = Math.min(1, realDt * 14); // Smooth continuous joint blending!

    // 1. Update sculpted villagers with render interpolation + blended animation controller
    for (const v of civ.villagers) {
      const rig = this.villagerRigs.get(v.id);
      if (!rig) continue;

      if (v.status === 'deceased') {
        rig.root.visible = false;
        continue;
      }

      rig.root.visible = true;
      const ix = v.prevX + (v.x - v.prevX) * interpAlpha;
      const iy = v.prevY + (v.y - v.prevY) * interpAlpha;
      const iz = v.prevZ + (v.z - v.prevZ) * interpAlpha;

      rig.root.position.set(
        (ix - halfX) * VOXEL_SCALE,
        iy * VOXEL_SCALE,
        (iz - halfZ) * VOXEL_SCALE
      );
      rig.hips.rotation.y = v.facing;

      const moving = v.speed > 0.25 && v.actionPhase === 'navigating' && v.grounded;
      const running = moving && v.activity === 'evacuating';
      const fatigued = (v.energy < 22 || v.injured) && !running;
      const wading = moving && v.inWaterDepth > 0.35;
      const p = v.animPhase;

      // Target joint poses (then blended smoothly toward target!)
      let hipsY = 0.305;
      let torsoX = 0, torsoY = 0, torsoZ = 0;
      let headX = 0, headY = 0;
      let lHipX = 0, rHipX = 0, lKneeX = 0, rKneeX = 0;
      let lShX = 0, lShZ = 0, rShX = 0, rShZ = 0, lElbX = 0, rElbX = 0;
      let showTool = false;

      if (!v.grounded) {
        // Falling animation!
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
          const armAmp = running ? 0.85 : 0.48;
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
          case 'harvesting': {
            const swing = Math.sin(p * 2.2);
            torsoX = 0.32 + swing * 0.12;
            rShX = -0.85 + swing * 0.55;
            rElbX = -0.55;
            lShX = -0.55 + swing * 0.25;
            lElbX = -0.5;
            break;
          }
          case 'building':
          case 'repairing': {
            const strike = Math.sin(p * 3.0);
            torsoX = 0.12 + Math.max(0, strike) * 0.08;
            rShX = -1.25 + strike * 0.72;
            rElbX = -0.65;
            lShX = -0.55;
            lElbX = -0.7;
            break;
          }
          case 'gathering_wood':
          case 'gathering_stone': {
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
          case 'salvaging': {
            hipsY = 0.22;
            lHipX = -0.85;
            lKneeX = 1.25;
            rHipX = -0.65;
            rKneeX = 1.05;
            torsoX = 0.42;
            const pry = Math.sin(p * 2.4) * 0.3;
            lShX = -0.9 + pry;
            rShX = -0.9 - pry;
            lElbX = -0.55;
            rElbX = -0.55;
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
          case 'regrouping': {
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
            headY = Math.sin(p * 0.65) * 0.30;
            break;
          }
        }
      } else {
        hipsY = 0.305 + Math.sin(p * 0.9) * 0.008;
        torsoZ = Math.sin(p * 0.5) * 0.025;
        headY = Math.sin(p * 0.65) * 0.32;
      }

      // Carrying arms override smoothly ONLY when actually carrying inventory and not performing work with a tool!
      const showCarry = v.carryingKind !== 'none' && v.carryingAmount > 0 && !showTool;
      if (showCarry) {
        lShX = -0.92;
        lShZ = 0.14;
        rShX = -0.92;
        rShZ = -0.14;
        lElbX = -0.65;
        rElbX = -0.65;
      }

      // Smooth blended application to persistent rig joints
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
        rig.carryWood.visible = v.carryingKind === 'wood';
        rig.carryStone.visible = v.carryingKind === 'stone';
        rig.carryFood.visible = v.carryingKind === 'food';
      }

      rig.selectRing.visible = selection?.kind === 'villager' && selection.id === v.id;
    }

    // 2. Update interpolated wildlife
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
      rig.root.position.set(
        (wx - halfX) * VOXEL_SCALE,
        wy * VOXEL_SCALE + hop,
        (wz - halfZ) * VOXEL_SCALE
      );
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

    // 3. Re-ground or remove props whenever terrain changes so NO prop ever floats in midair!
    const propsDirty = world.terrainVersion !== this.lastPropTerrainVersion;
    if (propsDirty) {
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

    // Wind sway on surviving shoreline reeds
    for (const p of this.groundedProps) {
      if (!p.alive || p.kind !== 'reed') continue;
      p.mesh.rotation.z = Math.sin(timeSec * 1.6 + p.phase) * 0.09;
      p.mesh.rotation.x = Math.cos(timeSec * 1.2 + p.phase) * 0.05;
    }

    // 4. Sync physical SalvageDeposit meshes on ground
    const activeDepIds = new Set<string>();
    for (const d of civ.deposits) {
      if (d.amount <= 0) continue;
      activeDepIds.add(d.id);
      let m = this.depositMeshes.get(d.id);
      if (!m) {
        const mat = d.kind === 'wood' ? this.depWoodMat : d.kind === 'stone' ? this.depStoneMat : this.depFoodMat;
        m = new THREE.Mesh(this.depositGeo, mat);
        m.castShadow = true;
        this.depositGroup.add(m);
        this.depositMeshes.set(d.id, m);
      }
      const gy = world.getGroundHeight(d.x, d.z);
      m.position.set(
        (d.x - halfX) * VOXEL_SCALE,
        gy * VOXEL_SCALE + 0.1,
        (d.z - halfZ) * VOXEL_SCALE
      );
    }
    for (const [id, mesh] of this.depositMeshes) {
      if (!activeDepIds.has(id)) {
        this.depositGroup.remove(mesh);
        this.depositMeshes.delete(id);
      }
    }

    this.windowGlowMat.opacity = Math.max(0, nightFactor * 0.85);
    for (const g of this.cottageGlows) {
      const st = civ.structures.find((s) => s.id === g.structureId);
      g.mesh.visible = Boolean(st && st.state === 'intact' && nightFactor > 0.12);
    }

    const lCol = nightFactor > 0.2 ? 1.0 : 0.78;
    this.lanternGlowMat.color.setRGB(0.96 * lCol, 0.78 * lCol, 0.42 * lCol);
  }

  dispose(): void {
    this.lanternGlowMat.dispose();
    this.windowGlowMat.dispose();
    this.depositGeo.dispose();
    this.depWoodMat.dispose();
    this.depStoneMat.dispose();
    this.depFoodMat.dispose();
  }
}
