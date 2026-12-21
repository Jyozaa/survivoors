import * as THREE from 'three';
import type { CivilizationSystem } from '@/civilization/civilization';
import type { SelectionTarget } from '@/core/types';
import type { GeneratedWorldResult } from '@/world/generator';
import { VOXEL_SCALE, WORLD_SIZE_X, WORLD_SIZE_Z } from '@/world/VoxelWorld';
import { createSculptedVillagerRig, type SculptedVillagerRig } from './CharacterMesher';

interface WildlifeMeshRig {
  root: THREE.Group;
  body: THREE.Group;
  leftWing?: THREE.Mesh;
  rightWing?: THREE.Mesh;
}

/**
 * Renders redesigned smooth sculpted villagers with full 2-segment limb articulation &
 * task-specific animations, plus smooth non-blocky wildlife, village props, swaying reeds,
 * and warm evening cottage windows.
 */
export class CharacterRenderer {
  readonly group = new THREE.Group();
  readonly propGroup = new THREE.Group();

  private villagerRigs = new Map<string, SculptedVillagerRig>();
  private wildlifeRigs = new Map<string, WildlifeMeshRig>();
  private reedMeshes: Array<{ mesh: THREE.Object3D; phase: number }> = [];
  private lanternLights: THREE.Mesh[] = [];
  private cottageGlows: Array<{ structureId: string; mesh: THREE.Mesh }> = [];

  private lanternGlowMat = new THREE.MeshBasicMaterial({ color: '#F5C469' });
  private windowGlowMat = new THREE.MeshBasicMaterial({
    color: '#F4BE63',
    transparent: true,
    opacity: 0,
  });

  constructor() {
    this.group.add(this.propGroup);
  }

  rebuildForWorld(civ: CivilizationSystem, meta: GeneratedWorldResult): void {
    for (const rig of this.villagerRigs.values()) this.group.remove(rig.root);
    this.villagerRigs.clear();
    for (const rig of this.wildlifeRigs.values()) this.group.remove(rig.root);
    this.wildlifeRigs.clear();

    while (this.propGroup.children.length > 0) {
      this.propGroup.remove(this.propGroup.children[0]);
    }
    this.reedMeshes = [];
    this.lanternLights = [];
    this.cottageGlows = [];

    // Build sculpted anatomical figurines for all persistent villagers
    for (const v of civ.villagers) {
      const rig = createSculptedVillagerRig(v.appearance, v.role);
      this.villagerRigs.set(v.id, rig);
      this.group.add(rig.root);
    }

    // Build smooth wildlife
    for (const w of civ.wildlife) {
      const rig = this.createWildlifeRig(w.species, w.color);
      this.wildlifeRigs.set(w.id, rig);
      this.group.add(rig.root);
    }

    this.buildProps(meta, civ);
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

  private buildProps(meta: GeneratedWorldResult, civ: CivilizationSystem): void {
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;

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

      if (a.kind === 'crate') {
        const m = new THREE.Mesh(crateGeo, woodMat);
        m.position.set(wx, wy + 0.11, wz);
        m.rotation.y = (i * 0.7) % Math.PI;
        m.castShadow = true;
        this.propGroup.add(m);
      } else if (a.kind === 'barrel') {
        const m = new THREE.Mesh(barrelGeo, barrelMat);
        m.position.set(wx, wy + 0.13, wz);
        m.castShadow = true;
        this.propGroup.add(m);
      } else if (a.kind === 'lantern') {
        const g = new THREE.Group();
        g.position.set(wx, wy, wz);
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.y = 0.29;
        const lamp = new THREE.Mesh(lanternHeadGeo, this.lanternGlowMat);
        lamp.position.y = 0.62;
        g.add(post, lamp);
        this.lanternLights.push(lamp);
        this.propGroup.add(g);
      } else if (a.kind === 'reed') {
        const cluster = new THREE.Group();
        cluster.position.set(wx, wy, wz);
        for (let r = 0; r < 3; r++) {
          const blade = new THREE.Mesh(reedGeo, reedMat);
          blade.position.set((r - 1) * 0.06, 0.19, (r % 2) * 0.05);
          blade.rotation.z = (r - 1) * 0.12;
          cluster.add(blade);
        }
        this.reedMeshes.push({ mesh: cluster, phase: i * 1.17 });
        this.propGroup.add(cluster);
      } else if (a.kind === 'rock') {
        const m = new THREE.Mesh(rockGeo, pebbleMat);
        m.position.set(wx, wy + 0.06, wz);
        m.scale.set(1.1, 0.65, 0.9);
        m.rotation.set(0.2, i * 1.3, 0.1);
        this.propGroup.add(m);
      }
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
    selection: SelectionTarget | null,
    timeSec: number,
    nightFactor: number
  ): void {
    const halfX = WORLD_SIZE_X * 0.5;
    const halfZ = WORLD_SIZE_Z * 0.5;

    for (const v of civ.villagers) {
      const rig = this.villagerRigs.get(v.id);
      if (!rig) continue;

      if (v.status === 'deceased') {
        rig.root.visible = false;
        continue;
      }

      rig.root.visible = true;
      rig.root.position.set(
        (v.x - halfX) * VOXEL_SCALE,
        v.y * VOXEL_SCALE,
        (v.z - halfZ) * VOXEL_SCALE
      );
      rig.hips.rotation.y = v.facing;

      const moving = v.speed > 0.25 && v.actionPhase === 'navigating';
      const running = moving && v.activity === 'evacuating';
      const fatigued = v.energy < 22 && !running;
      const p = v.animPhase;

      // Reset base joint poses before applying state-driven articulation
      rig.hips.position.y = 0.305;
      rig.torso.rotation.set(0, 0, 0);
      rig.head.rotation.set(0, 0, 0);
      rig.leftHip.rotation.set(0, 0, 0);
      rig.rightHip.rotation.set(0, 0, 0);
      rig.leftKnee.rotation.set(0, 0, 0);
      rig.rightKnee.rotation.set(0, 0, 0);
      rig.leftShoulder.rotation.set(0, 0, 0);
      rig.rightShoulder.rotation.set(0, 0, 0);
      rig.leftElbow.rotation.set(0, 0, 0);
      rig.rightElbow.rotation.set(0, 0, 0);
      rig.toolProp.visible = false;

      if (v.activity === 'startled') {
        // Brief alarmed recoil jump with raised arms!
        const hop = Math.abs(Math.sin(p * 1.4)) * 0.08;
        rig.hips.position.y = 0.305 + hop;
        rig.torso.rotation.x = -0.14;
        rig.leftShoulder.rotation.set(-1.35, 0, -0.35);
        rig.rightShoulder.rotation.set(-1.35, 0, 0.35);
        rig.leftElbow.rotation.x = -0.8;
        rig.rightElbow.rotation.x = -0.8;
        rig.head.rotation.y = Math.sin(p * 2.5) * 0.45;
      } else if (v.activity === 'trapped') {
        // Anxious stranded posture scanning for routes
        rig.torso.rotation.x = 0.08;
        rig.leftShoulder.rotation.set(-0.75, 0, -0.2);
        rig.rightShoulder.rotation.set(-0.75, 0, 0.2);
        rig.leftElbow.rotation.x = -0.9;
        rig.rightElbow.rotation.x = -0.9;
        rig.head.rotation.y = Math.sin(p * 1.8) * 0.65;
      } else if (moving) {
        // Grounded 2-segment articulated walk / run / fatigued gait
        const stride = Math.sin(p);
        const opp = Math.sin(p + Math.PI);
        const legAmp = running ? 0.78 : fatigued ? 0.36 : 0.54;
        const bounce = Math.abs(Math.cos(p)) * (running ? 0.055 : 0.025);

        rig.hips.position.y = 0.305 + bounce;
        rig.torso.rotation.x = running ? 0.22 : fatigued ? 0.14 : 0.05;
        rig.torso.rotation.z = stride * (running ? 0.06 : 0.03);

        // Hips & natural knee bend on trailing/lifted leg
        rig.leftHip.rotation.x = stride * legAmp;
        rig.rightHip.rotation.x = opp * legAmp;
        rig.leftKnee.rotation.x = Math.max(0, -Math.cos(p)) * (running ? 0.95 : 0.55);
        rig.rightKnee.rotation.x = Math.max(0, Math.cos(p)) * (running ? 0.95 : 0.55);

        // Arms swing opposite legs (or hold carried object steadily)
        if (v.carryingKind === 'none') {
          const armAmp = running ? 0.85 : 0.48;
          rig.leftShoulder.rotation.x = opp * armAmp;
          rig.rightShoulder.rotation.x = stride * armAmp;
          rig.leftElbow.rotation.x = running ? -0.95 : -0.35;
          rig.rightElbow.rotation.x = running ? -0.95 : -0.35;
        }
      } else if (v.actionPhase === 'performing') {
        // Distinct task-specific animations!
        switch (v.activity) {
          case 'farming': {
            // Rhythmic stooped hoeing
            const swing = Math.sin(p * 2.2);
            rig.torso.rotation.x = 0.32 + swing * 0.12;
            rig.rightShoulder.rotation.x = -0.85 + swing * 0.55;
            rig.rightElbow.rotation.x = -0.55;
            rig.leftShoulder.rotation.x = -0.55 + swing * 0.25;
            rig.leftElbow.rotation.x = -0.5;
            rig.toolProp.visible = true;
            break;
          }
          case 'building':
          case 'repairing': {
            // Hammering swing
            const strike = Math.sin(p * 3.0);
            rig.torso.rotation.x = 0.12 + Math.max(0, strike) * 0.08;
            rig.rightShoulder.rotation.x = -1.25 + strike * 0.72;
            rig.rightElbow.rotation.x = -0.65;
            rig.leftShoulder.rotation.x = -0.55;
            rig.leftElbow.rotation.x = -0.7;
            rig.toolProp.visible = true;
            break;
          }
          case 'gathering_wood': {
            // Chopping motion
            const chop = Math.sin(p * 2.6);
            rig.torso.rotation.y = chop * 0.24;
            rig.rightShoulder.rotation.set(-1.05 + chop * 0.65, 0, 0.25);
            rig.rightElbow.rotation.x = -0.5;
            rig.leftShoulder.rotation.set(-0.9 + chop * 0.45, 0, -0.2);
            rig.leftElbow.rotation.x = -0.5;
            rig.toolProp.visible = true;
            break;
          }
          case 'salvaging': {
            // Kneeling/crouched prying rubble
            rig.hips.position.y = 0.22;
            rig.leftHip.rotation.x = -0.85;
            rig.leftKnee.rotation.x = 1.25;
            rig.rightHip.rotation.x = -0.65;
            rig.rightKnee.rotation.x = 1.05;
            rig.torso.rotation.x = 0.42;
            const pry = Math.sin(p * 2.4) * 0.3;
            rig.leftShoulder.rotation.x = -0.9 + pry;
            rig.rightShoulder.rotation.x = -0.9 - pry;
            rig.leftElbow.rotation.x = -0.55;
            rig.rightElbow.rotation.x = -0.55;
            break;
          }
          case 'seeking_water':
          case 'eating': {
            // Stooped drinking / hand-to-mouth eating
            const sip = Math.sin(p * 2.0);
            rig.torso.rotation.x = v.activity === 'seeking_water' ? 0.36 : 0.06;
            rig.rightShoulder.rotation.x = -1.05 + sip * 0.22;
            rig.rightElbow.rotation.x = -1.15;
            rig.head.rotation.x = 0.14 + sip * 0.08;
            break;
          }
          case 'resting': {
            // Seated relaxed rest
            rig.hips.position.y = 0.19;
            rig.leftHip.rotation.x = -1.1;
            rig.leftKnee.rotation.x = 1.35;
            rig.rightHip.rotation.x = -1.1;
            rig.rightKnee.rotation.x = 1.35;
            rig.torso.rotation.x = 0.08;
            rig.leftShoulder.rotation.x = -0.35;
            rig.rightShoulder.rotation.x = -0.35;
            rig.head.rotation.x = 0.12 + Math.sin(p * 0.8) * 0.04;
            break;
          }
          case 'socializing':
          case 'regrouping': {
            // Expressive conversational nodding & hand gestures
            const gWave = Math.sin(p * 2.2);
            rig.head.rotation.x = Math.sin(p * 1.4) * 0.12;
            rig.head.rotation.y = Math.cos(p * 0.9) * 0.18;
            rig.rightShoulder.rotation.x = -0.55 + gWave * 0.22;
            rig.rightElbow.rotation.x = -0.75;
            rig.leftShoulder.rotation.x = -0.25;
            rig.leftElbow.rotation.x = -0.45;
            break;
          }
          default: {
            // Idle breathing + gentle weight shift + looking around
            rig.hips.position.y = 0.305 + Math.sin(p * 0.9) * 0.008;
            rig.torso.rotation.z = Math.sin(p * 0.5) * 0.03;
            rig.head.rotation.y = Math.sin(p * 0.65) * 0.30;
            break;
          }
        }
      } else {
        // Selecting / quiet idle breathing & look-around
        rig.hips.position.y = 0.305 + Math.sin(p * 0.9) * 0.008;
        rig.torso.rotation.z = Math.sin(p * 0.5) * 0.025;
        rig.head.rotation.y = Math.sin(p * 0.65) * 0.32;
      }

      // Carrying pose & real attached resource visual (disappears immediately when deposited!)
      if (v.carryingKind !== 'none' && v.carryingAmount > 0) {
        rig.leftShoulder.rotation.set(-0.92, 0, 0.14);
        rig.rightShoulder.rotation.set(-0.92, 0, -0.14);
        rig.leftElbow.rotation.x = -0.65;
        rig.rightElbow.rotation.x = -0.65;
        rig.carryGroup.visible = true;
        rig.carryWood.visible = v.carryingKind === 'wood';
        rig.carryStone.visible = v.carryingKind === 'stone';
        rig.carryFood.visible = v.carryingKind === 'food' || v.carryingKind === 'water';
      } else {
        rig.carryGroup.visible = false;
      }

      rig.selectRing.visible = selection?.kind === 'villager' && selection.id === v.id;
    }

    // Update smooth wildlife
    for (const w of civ.wildlife) {
      const rig = this.wildlifeRigs.get(w.id);
      if (!rig) continue;
      if (!w.alive) {
        rig.root.visible = false;
        continue;
      }
      rig.root.visible = true;
      const hop =
        w.state === 'move' || w.state === 'flee'
          ? Math.abs(Math.sin(w.animPhase)) * (w.species === 'rabbit' ? 0.11 : 0.06)
          : 0;
      rig.root.position.set(
        (w.x - halfX) * VOXEL_SCALE,
        w.y * VOXEL_SCALE + hop,
        (w.z - halfZ) * VOXEL_SCALE
      );
      rig.body.rotation.y = Math.atan2(w.vx, w.vz) || w.facing;
      if (w.species === 'bird' && rig.leftWing && rig.rightWing) {
        const flap = w.state === 'move' || w.state === 'flee' ? Math.sin(w.animPhase * 1.8) * 0.7 : 0.08;
        rig.leftWing.rotation.z = flap;
        rig.rightWing.rotation.z = -flap;
      }
    }

    for (const r of this.reedMeshes) {
      r.mesh.rotation.z = Math.sin(timeSec * 1.6 + r.phase) * 0.09;
      r.mesh.rotation.x = Math.cos(timeSec * 1.2 + r.phase) * 0.05;
    }

    this.windowGlowMat.opacity = Math.max(0, nightFactor * 0.82);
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
  }
}
