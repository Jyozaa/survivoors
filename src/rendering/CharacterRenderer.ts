import * as THREE from 'three';
import type { CivilizationSystem } from '@/civilization/civilization';
import type { SelectionTarget, VillagerData } from '@/core/types';
import type { GeneratedWorldResult } from '@/world/generator';
import { VOXEL_SCALE, WORLD_SIZE_X, WORLD_SIZE_Z } from '@/world/VoxelWorld';

interface VillagerMeshRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  carryBundle: THREE.Mesh;
  carryMat: THREE.MeshStandardMaterial;
  selectRing: THREE.Mesh;
}

interface WildlifeMeshRig {
  root: THREE.Group;
  body: THREE.Group;
  leftWing?: THREE.Mesh;
  rightWing?: THREE.Mesh;
}

/**
 * Renders smooth, non-blocky articulated miniature villagers, wildlife (rabbits & birds),
 * village props (lanterns, crates, barrels, swaying shoreline reeds), and warm evening
 * cottage window lights linked directly to authoritative structure state.
 */
export class CharacterRenderer {
  readonly group = new THREE.Group();
  readonly propGroup = new THREE.Group();

  private villagerRigs = new Map<string, VillagerMeshRig>();
  private wildlifeRigs = new Map<string, WildlifeMeshRig>();
  private reedMeshes: Array<{ mesh: THREE.Object3D; phase: number }> = [];
  private lanternLights: THREE.Mesh[] = [];
  private cottageGlows: Array<{ structureId: string; mesh: THREE.Mesh }> = [];

  // Shared smooth non-blocky geometries
  private headGeo = new THREE.SphereGeometry(0.115, 14, 12);
  private torsoGeo = new THREE.CapsuleGeometry(0.105, 0.16, 6, 12);
  private limbGeo = new THREE.CapsuleGeometry(0.036, 0.13, 4, 8);
  private shadowGeo = new THREE.CircleGeometry(0.17, 14);
  private ringGeo = new THREE.RingGeometry(0.20, 0.26, 20);
  private carryGeo = new THREE.BoxGeometry(0.14, 0.10, 0.14);
  private hatBrimGeo = new THREE.CylinderGeometry(0.19, 0.21, 0.024, 14);
  private hatCrownGeo = new THREE.CylinderGeometry(0.095, 0.125, 0.08, 12);
  private capGeo = new THREE.SphereGeometry(0.122, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);

  private shadowMat = new THREE.MeshBasicMaterial({
    color: '#1A1F1A',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  private selectRingMat = new THREE.MeshBasicMaterial({
    color: '#E4BF7B',
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private lanternGlowMat = new THREE.MeshBasicMaterial({ color: '#F5C469' });
  private windowGlowMat = new THREE.MeshBasicMaterial({
    color: '#F4BE63',
    transparent: true,
    opacity: 0,
  });

  constructor() {
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.group.add(this.propGroup);
  }

  rebuildForWorld(civ: CivilizationSystem, meta: GeneratedWorldResult): void {
    // Clear existing villager & wildlife rigs
    for (const rig of this.villagerRigs.values()) this.group.remove(rig.root);
    this.villagerRigs.clear();
    for (const rig of this.wildlifeRigs.values()) this.group.remove(rig.root);
    this.wildlifeRigs.clear();

    // Clear props
    while (this.propGroup.children.length > 0) {
      this.propGroup.remove(this.propGroup.children[0]);
    }
    this.reedMeshes = [];
    this.lanternLights = [];
    this.cottageGlows = [];

    // Build smooth articulated villagers
    for (const v of civ.villagers) {
      const rig = this.createVillagerRig(v);
      this.villagerRigs.set(v.id, rig);
      this.group.add(rig.root);
    }

    // Build smooth wildlife
    for (const w of civ.wildlife) {
      const rig = this.createWildlifeRig(w.species, w.color);
      this.wildlifeRigs.set(w.id, rig);
      this.group.add(rig.root);
    }

    // Build village props & swaying reeds
    this.buildProps(meta, civ);
  }

  private createVillagerRig(v: VillagerData): VillagerMeshRig {
    const root = new THREE.Group();
    const s = v.appearance.scale;
    root.scale.set(s, s, s);

    // Grounded contact shadow
    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    shadow.position.y = 0.015;
    root.add(shadow);

    // Selection grounding ring
    const selectRing = new THREE.Mesh(this.ringGeo, this.selectRingMat);
    selectRing.position.y = 0.025;
    selectRing.visible = false;
    root.add(selectRing);

    const body = new THREE.Group();
    root.add(body);

    const tunicMat = new THREE.MeshStandardMaterial({
      color: v.appearance.tunicColor,
      roughness: 0.78,
    });
    const trouserMat = new THREE.MeshStandardMaterial({
      color: v.appearance.trouserColor,
      roughness: 0.85,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: v.appearance.skinColor,
      roughness: 0.72,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: v.appearance.hairColor,
      roughness: 0.82,
    });

    // Legs
    const leftLeg = new THREE.Mesh(this.limbGeo, trouserMat);
    leftLeg.position.set(-0.052, 0.14, 0);
    leftLeg.castShadow = true;
    body.add(leftLeg);

    const rightLeg = new THREE.Mesh(this.limbGeo, trouserMat);
    rightLeg.position.set(0.052, 0.14, 0);
    rightLeg.castShadow = true;
    body.add(rightLeg);

    // Smooth torso
    const torso = new THREE.Mesh(this.torsoGeo, tunicMat);
    torso.position.y = 0.33;
    torso.castShadow = true;
    body.add(torso);

    // Arms
    const leftArm = new THREE.Mesh(this.limbGeo, tunicMat);
    leftArm.position.set(-0.135, 0.35, 0);
    leftArm.castShadow = true;
    body.add(leftArm);

    const rightArm = new THREE.Mesh(this.limbGeo, tunicMat);
    rightArm.position.set(0.135, 0.35, 0);
    rightArm.castShadow = true;
    body.add(rightArm);

    // Smooth head + hair/hat variant
    const headGroup = new THREE.Group();
    headGroup.position.y = 0.56;
    const headMesh = new THREE.Mesh(this.headGeo, skinMat);
    headMesh.castShadow = true;
    headGroup.add(headMesh);

    // Hair cap
    const hair = new THREE.Mesh(this.capGeo, hairMat);
    hair.position.y = 0.015;
    hair.rotation.x = -0.2;
    headGroup.add(hair);

    // Minimal readable eyes
    const eyeGeo = new THREE.SphereGeometry(0.016, 6, 6);
    const eyeMat = new THREE.MeshBasicMaterial({ color: '#26211E' });
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(-0.04, 0.01, 0.102);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeR.position.set(0.04, 0.01, 0.102);
    headGroup.add(eyeL, eyeR);

    if (v.appearance.hatStyle === 'straw') {
      const strawMat = new THREE.MeshStandardMaterial({ color: '#D3B77E', roughness: 0.9 });
      const brim = new THREE.Mesh(this.hatBrimGeo, strawMat);
      brim.position.y = 0.065;
      const crown = new THREE.Mesh(this.hatCrownGeo, strawMat);
      crown.position.y = 0.10;
      headGroup.add(brim, crown);
    } else if (v.appearance.hatStyle === 'hood') {
      const hood = new THREE.Mesh(this.capGeo, tunicMat);
      hood.scale.set(1.08, 1.12, 1.08);
      hood.position.set(0, 0.01, -0.01);
      headGroup.add(hood);
    } else if (v.appearance.hatStyle === 'cap') {
      const capMat = new THREE.MeshStandardMaterial({ color: '#58665B', roughness: 0.85 });
      const cap = new THREE.Mesh(this.capGeo, capMat);
      cap.scale.set(1.04, 0.95, 1.04);
      cap.position.y = 0.03;
      headGroup.add(cap);
    }

    body.add(headGroup);

    // Carried resource bundle (hidden unless carrying wood/stone/food)
    const carryMat = new THREE.MeshStandardMaterial({ color: '#8E6947', roughness: 0.85 });
    const carryBundle = new THREE.Mesh(this.carryGeo, carryMat);
    carryBundle.position.set(0, 0.34, 0.17);
    carryBundle.visible = false;
    body.add(carryBundle);

    return {
      root,
      body,
      head: headGroup,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      carryBundle,
      carryMat,
      selectRing,
    };
  }

  private createWildlifeRig(species: 'rabbit' | 'bird', color: string): WildlifeMeshRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.82 });

    if (species === 'rabbit') {
      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), mat);
      torso.scale.set(0.85, 0.78, 1.15);
      torso.position.y = 0.09;
      torso.castShadow = true;
      body.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), mat);
      head.position.set(0, 0.15, 0.09);
      body.add(head);

      const earGeo = new THREE.CapsuleGeometry(0.016, 0.065, 4, 6);
      const earL = new THREE.Mesh(earGeo, mat);
      earL.position.set(-0.028, 0.23, 0.08);
      earL.rotation.z = 0.14;
      const earR = new THREE.Mesh(earGeo, mat);
      earR.position.set(0.028, 0.23, 0.08);
      earR.rotation.z = -0.14;
      body.add(earL, earR);

      const tail = new THREE.Mesh(
        new THREE.SphereGeometry(0.032, 6, 6),
        new THREE.MeshStandardMaterial({ color: '#F0ECE3', roughness: 0.9 })
      );
      tail.position.set(0, 0.09, -0.11);
      body.add(tail);

      return { root, body };
    } else {
      // Smooth little songbird / lakeside gull
      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), mat);
      torso.scale.set(0.82, 0.78, 1.25);
      torso.position.y = 0.085;
      body.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), mat);
      head.position.set(0, 0.135, 0.075);
      body.add(head);

      const beak = new THREE.Mesh(
        new THREE.ConeGeometry(0.018, 0.05, 6),
        new THREE.MeshStandardMaterial({ color: '#D49A4A', roughness: 0.7 })
      );
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.13, 0.125);
      body.add(beak);

      const wingGeo = new THREE.BoxGeometry(0.11, 0.015, 0.07);
      const leftWing = new THREE.Mesh(wingGeo, mat);
      leftWing.position.set(-0.08, 0.10, 0);
      const rightWing = new THREE.Mesh(wingGeo, mat);
      rightWing.position.set(0.08, 0.10, 0);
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

    // Warm evening window glow planes for intact cottages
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

    // Update villagers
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
      rig.body.rotation.y = v.facing;

      const moving = v.speed > 0.25;
      const stride = moving ? Math.sin(v.animPhase) : 0;
      const amp = v.activity === 'evacuating' ? 0.72 : 0.45;

      rig.leftLeg.rotation.x = stride * amp;
      rig.rightLeg.rotation.x = -stride * amp;

      // Subtle bounce while walking/running, work swing during tasks
      if (moving) {
        rig.body.position.y = Math.abs(Math.cos(v.animPhase)) * (v.activity === 'evacuating' ? 0.045 : 0.025);
        rig.body.rotation.x = v.activity === 'evacuating' ? 0.16 : 0.04;
      } else {
        rig.body.position.y = Math.sin(v.animPhase) * 0.008;
        rig.body.rotation.x = 0;
      }

      const isWorking =
        !moving &&
        (v.activity === 'farming' ||
          v.activity === 'building' ||
          v.activity === 'repairing' ||
          v.activity === 'gathering_wood' ||
          v.activity === 'salvaging');

      if (v.carryingKind !== 'none') {
        rig.leftArm.rotation.x = -0.85;
        rig.rightArm.rotation.x = -0.85;
        rig.carryBundle.visible = true;
        rig.carryMat.color.set(
          v.carryingKind === 'stone' ? '#8B8376' : v.carryingKind === 'food' ? '#C7A95A' : '#8E6947'
        );
      } else if (isWorking) {
        const swing = Math.sin(v.animPhase * 2.5) * 0.65 - 0.45;
        rig.rightArm.rotation.x = swing;
        rig.leftArm.rotation.x = -0.3;
        rig.carryBundle.visible = false;
      } else {
        rig.leftArm.rotation.x = -stride * amp * 0.8;
        rig.rightArm.rotation.x = stride * amp * 0.8;
        rig.carryBundle.visible = false;
      }

      // Gentle head look-around when idle or startled glance
      rig.head.rotation.y = moving ? 0 : Math.sin(v.animPhase * 0.65) * 0.25;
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

    // Sway shoreline reeds gently in the wind
    for (const r of this.reedMeshes) {
      r.mesh.rotation.z = Math.sin(timeSec * 1.6 + r.phase) * 0.09;
      r.mesh.rotation.x = Math.cos(timeSec * 1.2 + r.phase) * 0.05;
    }

    // Evening/night warm window glow only on intact occupied cottages!
    this.windowGlowMat.opacity = Math.max(0, nightFactor * 0.82);
    for (const g of this.cottageGlows) {
      const st = civ.structures.find((s) => s.id === g.structureId);
      g.mesh.visible = Boolean(st && st.state === 'intact' && nightFactor > 0.12);
    }

    // Lantern glow intensity
    const lCol = nightFactor > 0.2 ? 1.0 : 0.78;
    this.lanternGlowMat.color.setRGB(0.96 * lCol, 0.78 * lCol, 0.42 * lCol);
  }

  dispose(): void {
    this.headGeo.dispose();
    this.torsoGeo.dispose();
    this.limbGeo.dispose();
    this.shadowGeo.dispose();
    this.ringGeo.dispose();
    this.carryGeo.dispose();
    this.hatBrimGeo.dispose();
    this.hatCrownGeo.dispose();
    this.capGeo.dispose();
    this.shadowMat.dispose();
    this.selectRingMat.dispose();
    this.lanternGlowMat.dispose();
    this.windowGlowMat.dispose();
  }
}
