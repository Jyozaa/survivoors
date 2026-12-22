import * as THREE from 'three';
import type { VillagerAppearance, VillagerRole } from '@/core/types';

export interface SculptedVillagerRig {
  root: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  carryGroup: THREE.Group;
  carryWood: THREE.Group;
  carryStone: THREE.Mesh;
  carryFood: THREE.Mesh;
  /** Generic tinted cargo crate for clay, bricks, ore, metal, fuel, machinery & electronics */
  carryCrate: THREE.Mesh;
  toolProp: THREE.Group;
  selectRing: THREE.Mesh;
  /** Base appearance scale (life-stage scale is multiplied on top by the renderer) */
  baseScaleY: number;
  baseScaleXZ: number;
  /** Appearance signature used to rebuild rig when attire/hair evolves with age or era */
  signature: string;
  /** Per-rig materials to dispose when the rig is evicted */
  ownedMaterials: THREE.Material[];
}

export function appearanceSignature(appearance: VillagerAppearance, role: VillagerRole): string {
  return [
    appearance.tunicColor,
    appearance.accentColor,
    appearance.trouserColor,
    appearance.hairColor,
    appearance.skinColor,
    appearance.hairStyle,
    appearance.garmentStyle,
    appearance.hatStyle,
    role,
  ].join('|');
}

// Reusable sculpted anatomical geometries (shared across all 32+ villagers for high FPS!)
let sharedGeos: ReturnType<typeof buildSharedGeometries> | null = null;

function buildSharedGeometries() {
  // 1. Sculpted head profile (slightly tapered jaw + smooth cranium, NOT a plain sphere)
  const headPts = [
    new THREE.Vector2(0.0, -0.095),
    new THREE.Vector2(0.048, -0.088),
    new THREE.Vector2(0.084, -0.048),
    new THREE.Vector2(0.096, 0.005),
    new THREE.Vector2(0.092, 0.056),
    new THREE.Vector2(0.064, 0.092),
    new THREE.Vector2(0.0, 0.104),
  ];
  const head = new THREE.LatheGeometry(headPts, 18);
  head.computeVertexNormals();

  // 2. Neck connecting torso & head cleanly
  const neck = new THREE.CylinderGeometry(0.036, 0.046, 0.065, 12);

  // 3. Sculpted Tunic Torso (broad shoulders, gentle waist cinch, flared tunic hem)
  const tunicPts = [
    new THREE.Vector2(0.0, -0.14),
    new THREE.Vector2(0.118, -0.135),
    new THREE.Vector2(0.106, -0.05),
    new THREE.Vector2(0.086, 0.02),
    new THREE.Vector2(0.108, 0.11),
    new THREE.Vector2(0.102, 0.155),
    new THREE.Vector2(0.052, 0.175),
    new THREE.Vector2(0.0, 0.178),
  ];
  const tunicTorso = new THREE.LatheGeometry(tunicPts, 18);
  tunicTorso.scale(1.12, 1.0, 0.84); // Natural human chest wider X than Z!
  tunicTorso.computeVertexNormals();

  // 4. Flared Skirt / Dress Tunic variant
  const skirtPts = [
    new THREE.Vector2(0.0, -0.175),
    new THREE.Vector2(0.145, -0.170),
    new THREE.Vector2(0.115, -0.06),
    new THREE.Vector2(0.080, 0.02),
    new THREE.Vector2(0.100, 0.11),
    new THREE.Vector2(0.092, 0.155),
    new THREE.Vector2(0.048, 0.175),
    new THREE.Vector2(0.0, 0.178),
  ];
  const skirtTorso = new THREE.LatheGeometry(skirtPts, 18);
  skirtTorso.scale(1.08, 1.0, 0.88);
  skirtTorso.computeVertexNormals();

  // 5. Pelvis / Belt band
  const belt = new THREE.CylinderGeometry(0.092, 0.098, 0.032, 16);
  belt.scale(1.12, 1.0, 0.86);

  // 6. Contoured Upper & Lower Arms (tapered organic limbs with joint caps)
  const upperArm = new THREE.CylinderGeometry(0.036, 0.030, 0.135, 10);
  upperArm.translate(0, -0.068, 0);
  const shoulderCap = new THREE.SphereGeometry(0.038, 10, 8);
  const forearm = new THREE.CylinderGeometry(0.029, 0.023, 0.125, 10);
  forearm.translate(0, -0.062, 0);
  const hand = new THREE.SphereGeometry(0.026, 8, 8);
  hand.scale(0.9, 1.1, 0.78);
  hand.translate(0, -0.132, 0);

  // 7. Contoured Thigh, Calf & Sculpted Boot
  const thigh = new THREE.CylinderGeometry(0.044, 0.036, 0.15, 10);
  thigh.translate(0, -0.075, 0);
  const kneeCap = new THREE.SphereGeometry(0.036, 8, 8);
  const calf = new THREE.CylinderGeometry(0.035, 0.027, 0.145, 10);
  calf.translate(0, -0.072, 0);
  const boot = new THREE.CapsuleGeometry(0.031, 0.042, 6, 10);
  boot.rotateX(Math.PI / 2);
  boot.translate(0, -0.155, 0.022);

  // 8. Facial features (subtle nose, eyes, ears)
  const nose = new THREE.SphereGeometry(0.015, 8, 6);
  nose.scale(0.85, 1.15, 1.1);
  const eye = new THREE.SphereGeometry(0.013, 8, 6);
  const ear = new THREE.SphereGeometry(0.020, 8, 6);
  ear.scale(0.55, 1.15, 0.85);

  // 9. Hair & Hat sculpted meshes
  const hairCrown = new THREE.SphereGeometry(0.103, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const hairBun = new THREE.SphereGeometry(0.046, 12, 10);
  const hairBraid = new THREE.CapsuleGeometry(0.022, 0.095, 5, 8);
  const hairBobBack = new THREE.CylinderGeometry(0.102, 0.094, 0.11, 14, 1, false, Math.PI * 0.25, Math.PI * 1.5);
  const hairCurl = new THREE.SphereGeometry(0.038, 8, 8);

  const strawHatPts = [
    new THREE.Vector2(0.0, 0.088),
    new THREE.Vector2(0.075, 0.082),
    new THREE.Vector2(0.104, 0.022),
    new THREE.Vector2(0.188, 0.008),
    new THREE.Vector2(0.200, -0.006),
    new THREE.Vector2(0.104, 0.002),
  ];
  const strawHat = new THREE.LatheGeometry(strawHatPts, 20);
  strawHat.computeVertexNormals();

  const clothCap = new THREE.SphereGeometry(0.108, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.54);
  const headband = new THREE.TorusGeometry(0.098, 0.014, 8, 18);
  headband.rotateX(Math.PI / 2);

  // Industrial hard hat (dome + short brim) and Tomorrow-era smart visor band
  const hardhatPts = [
    new THREE.Vector2(0.0, 0.118),
    new THREE.Vector2(0.06, 0.112),
    new THREE.Vector2(0.098, 0.07),
    new THREE.Vector2(0.112, 0.012),
    new THREE.Vector2(0.132, 0.004),
    new THREE.Vector2(0.132, -0.006),
    new THREE.Vector2(0.104, -0.002),
  ];
  const hardhat = new THREE.LatheGeometry(hardhatPts, 18);
  hardhat.computeVertexNormals();
  const visor = new THREE.TorusGeometry(0.1, 0.017, 6, 20, Math.PI * 1.05);
  visor.rotateX(Math.PI / 2);
  visor.rotateY(Math.PI * 0.975);

  // Modern collar / Tomorrow chest seam detail
  const collar = new THREE.TorusGeometry(0.06, 0.013, 6, 16);
  collar.rotateX(Math.PI / 2);
  const seam = new THREE.BoxGeometry(0.018, 0.2, 0.012);
  const cargoCrate = new THREE.BoxGeometry(0.15, 0.12, 0.13);

  // 10. Role Accessories: Scout Cloak, Builder Apron, Forager Wicker Basket, Satchel
  const cloakPts = [
    new THREE.Vector2(0.065, 0.165),
    new THREE.Vector2(0.128, 0.12),
    new THREE.Vector2(0.148, -0.02),
    new THREE.Vector2(0.168, -0.17),
  ];
  const cloak = new THREE.LatheGeometry(cloakPts, 14, Math.PI * 0.32, Math.PI * 1.36);
  cloak.computeVertexNormals();

  const apron = new THREE.BoxGeometry(0.145, 0.24, 0.024);
  const basket = new THREE.CylinderGeometry(0.072, 0.056, 0.165, 12);
  const satchel = new THREE.BoxGeometry(0.085, 0.095, 0.042);

  // 11. Carried resource props & work tools
  const woodLog = new THREE.CylinderGeometry(0.028, 0.030, 0.24, 8);
  woodLog.rotateZ(Math.PI / 2);
  const stoneBlock = new THREE.DodecahedronGeometry(0.078, 0);
  const foodSack = new THREE.SphereGeometry(0.075, 10, 8);
  foodSack.scale(1.0, 1.15, 0.85);
  const toolHandle = new THREE.CylinderGeometry(0.012, 0.014, 0.26, 6);
  const malletHead = new THREE.CylinderGeometry(0.032, 0.032, 0.085, 8);
  malletHead.rotateZ(Math.PI / 2);

  // 12. Grounding contact shadow & subtle selection ring
  const shadow = new THREE.CircleGeometry(0.185, 16);
  shadow.rotateX(-Math.PI / 2);
  const selectRing = new THREE.RingGeometry(0.22, 0.275, 24);
  selectRing.rotateX(-Math.PI / 2);

  return {
    head,
    neck,
    tunicTorso,
    skirtTorso,
    belt,
    upperArm,
    shoulderCap,
    forearm,
    hand,
    thigh,
    kneeCap,
    calf,
    boot,
    nose,
    eye,
    ear,
    hairCrown,
    hairBun,
    hairBraid,
    hairBobBack,
    hairCurl,
    strawHat,
    clothCap,
    headband,
    hardhat,
    visor,
    collar,
    seam,
    cargoCrate,
    cloak,
    apron,
    basket,
    satchel,
    woodLog,
    stoneBlock,
    foodSack,
    toolHandle,
    malletHead,
    shadow,
    selectRing,
  };
}

export function getSharedCharacterGeometries() {
  if (!sharedGeos) {
    sharedGeos = buildSharedGeometries();
  }
  return sharedGeos;
}

const sharedShadowMat = new THREE.MeshBasicMaterial({
  color: '#171C17',
  transparent: true,
  opacity: 0.34,
  depthWrite: false,
});
const sharedSelectMat = new THREE.MeshBasicMaterial({
  color: '#E4BF7B',
  transparent: true,
  opacity: 0.92,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const sharedEyeMat = new THREE.MeshBasicMaterial({ color: '#241F1C' });
const sharedBootMat = new THREE.MeshStandardMaterial({ color: '#46372C', roughness: 0.88 });
const sharedBeltMat = new THREE.MeshStandardMaterial({ color: '#543E2D', roughness: 0.85 });
const sharedStrawMat = new THREE.MeshStandardMaterial({ color: '#D3B678', roughness: 0.92 });
const sharedBasketMat = new THREE.MeshStandardMaterial({ color: '#B48D5B', roughness: 0.90 });
const sharedWoodMat = new THREE.MeshStandardMaterial({ color: '#8C6543', roughness: 0.86 });
const sharedStoneMat = new THREE.MeshStandardMaterial({ color: '#8A8377', roughness: 0.90 });
const sharedFoodMat = new THREE.MeshStandardMaterial({ color: '#C8A65C', roughness: 0.88 });
const sharedIronMat = new THREE.MeshStandardMaterial({ color: '#696F74', roughness: 0.62, metalness: 0.25 });
const sharedHardhatMat = new THREE.MeshStandardMaterial({ color: '#E0B23E', roughness: 0.5 });
const sharedVisorMat = new THREE.MeshStandardMaterial({
  color: '#7FD6E4',
  emissive: '#2E7F8C',
  emissiveIntensity: 0.55,
  roughness: 0.25,
  metalness: 0.3,
});

/** Shared cargo tints for processed & advanced resources */
export const CARGO_MATERIALS: Record<string, THREE.MeshStandardMaterial> = {
  clay: new THREE.MeshStandardMaterial({ color: '#B07A55', roughness: 0.92 }),
  bricks: new THREE.MeshStandardMaterial({ color: '#A44F3A', roughness: 0.88 }),
  ore: new THREE.MeshStandardMaterial({ color: '#7C6A5C', roughness: 0.8, metalness: 0.2 }),
  metal: new THREE.MeshStandardMaterial({ color: '#9AA3AA', roughness: 0.4, metalness: 0.7 }),
  fuel: new THREE.MeshStandardMaterial({ color: '#2B2826', roughness: 0.75 }),
  machinery: new THREE.MeshStandardMaterial({ color: '#6F7A84', roughness: 0.5, metalness: 0.5 }),
  electronics: new THREE.MeshStandardMaterial({ color: '#3F7F86', emissive: '#1C4A50', roughness: 0.35 }),
};

/**
 * Builds an articulated, sculpted non-blocky miniature human figurine with coherent anatomy,
 * distinct hairstyle, garment silhouette, facial features, and role accessories.
 */
export function createSculptedVillagerRig(
  appearance: VillagerAppearance,
  role: VillagerRole
): SculptedVillagerRig {
  const g = getSharedCharacterGeometries();

  const root = new THREE.Group();
  // Balanced miniature scale readable across the enlarged 192x192 island without dwarfing cottages
  const baseScale = 1.18 * appearance.heightScale;
  root.scale.set(baseScale * appearance.buildWidth, baseScale, baseScale * appearance.buildWidth);
  const ownedMaterials: THREE.Material[] = [];

  const shadow = new THREE.Mesh(g.shadow, sharedShadowMat);
  shadow.position.y = 0.014;
  root.add(shadow);

  const selectRing = new THREE.Mesh(g.selectRing, sharedSelectMat);
  selectRing.position.y = 0.026;
  selectRing.visible = false;
  root.add(selectRing);

  const tunicMat = new THREE.MeshStandardMaterial({ color: appearance.tunicColor, roughness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: appearance.accentColor, roughness: 0.82 });
  const trouserMat = new THREE.MeshStandardMaterial({ color: appearance.trouserColor, roughness: 0.86 });
  const skinMat = new THREE.MeshStandardMaterial({ color: appearance.skinColor, roughness: 0.72 });
  const hairMat = new THREE.MeshStandardMaterial({ color: appearance.hairColor, roughness: 0.82 });
  ownedMaterials.push(tunicMat, accentMat, trouserMat, skinMat, hairMat);

  // Pelvis/hips root at Y = 0.30 (leg length = 0.30)
  const hips = new THREE.Group();
  hips.position.y = 0.305;
  root.add(hips);

  // --- Articulated 2-segment Legs ---
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.056, 0.0, 0);
    const thigh = new THREE.Mesh(g.thigh, trouserMat);
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.145;
    const kneeCap = new THREE.Mesh(g.kneeCap, trouserMat);
    const calf = new THREE.Mesh(g.calf, trouserMat);
    calf.castShadow = true;
    const boot = new THREE.Mesh(g.boot, sharedBootMat);
    boot.castShadow = true;
    knee.add(kneeCap, calf, boot);
    hip.add(knee);
    hips.add(hip);
    return { hip, knee };
  };

  const leftL = buildLeg(-1);
  const rightL = buildLeg(1);

  // --- Sculpted Torso, Belt, Neck & Role Garments ---
  const torso = new THREE.Group();
  torso.position.y = 0.125;
  hips.add(torso);

  const torsoMesh = new THREE.Mesh(
    appearance.garmentStyle === 'skirt' ? g.skirtTorso : g.tunicTorso,
    tunicMat
  );
  torsoMesh.castShadow = true;
  torso.add(torsoMesh);

  const beltMesh = new THREE.Mesh(g.belt, sharedBeltMat);
  beltMesh.position.y = -0.02;
  torso.add(beltMesh);

  const neckMesh = new THREE.Mesh(g.neck, skinMat);
  neckMesh.position.y = 0.195;
  torso.add(neckMesh);

  // Role-specific clothing & gear
  if (appearance.garmentStyle === 'apron' || role === 'builder') {
    const apron = new THREE.Mesh(g.apron, accentMat);
    apron.position.set(0, -0.025, 0.095);
    torso.add(apron);
  }
  if (appearance.garmentStyle === 'cloak' || role === 'scout') {
    const cloak = new THREE.Mesh(g.cloak, accentMat);
    cloak.material = new THREE.MeshStandardMaterial({
      color: appearance.accentColor,
      roughness: 0.86,
      side: THREE.DoubleSide,
    });
    ownedMaterials.push(cloak.material);
    cloak.position.set(0, 0.01, -0.015);
    cloak.castShadow = true;
    torso.add(cloak);

    const satchel = new THREE.Mesh(g.satchel, sharedBeltMat);
    satchel.position.set(-0.105, -0.055, 0.035);
    satchel.rotation.z = 0.18;
    torso.add(satchel);
  }
  if (appearance.garmentStyle === 'workwear') {
    const apron = new THREE.Mesh(g.apron, accentMat);
    apron.scale.set(1.05, 0.8, 1);
    apron.position.set(0, 0.02, 0.094);
    torso.add(apron);
  }
  if (appearance.garmentStyle === 'modern' || appearance.garmentStyle === 'tomorrow') {
    const collar = new THREE.Mesh(g.collar, accentMat);
    collar.position.y = 0.168;
    torso.add(collar);
    if (appearance.garmentStyle === 'tomorrow') {
      const seamMesh = new THREE.Mesh(g.seam, sharedVisorMat);
      seamMesh.position.set(0, 0.04, 0.1);
      torso.add(seamMesh);
    }
  }
  if (role === 'forager') {
    const basket = new THREE.Mesh(g.basket, sharedBasketMat);
    basket.position.set(0, 0.035, -0.118);
    basket.rotation.x = 0.12;
    basket.castShadow = true;
    torso.add(basket);
  }

  // --- Articulated 2-segment Arms ---
  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.122, 0.132, 0);
    const cap = new THREE.Mesh(g.shoulderCap, tunicMat);
    const upper = new THREE.Mesh(g.upperArm, tunicMat);
    upper.castShadow = true;
    shoulder.add(cap, upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.128;
    const foreMat = role === 'farmer' ? skinMat : tunicMat; // Farmers wear rolled sleeves!
    const fore = new THREE.Mesh(g.forearm, foreMat);
    fore.castShadow = true;
    const hand = new THREE.Mesh(g.hand, skinMat);
    elbow.add(fore, hand);
    shoulder.add(elbow);
    torso.add(shoulder);
    return { shoulder, elbow };
  };

  const leftA = buildArm(-1);
  const rightA = buildArm(1);

  // Hand tool (mallet for builders, wooden hoe for farmers — shown while actively working!)
  const toolProp = new THREE.Group();
  toolProp.position.set(0, -0.125, 0.04);
  toolProp.rotation.x = Math.PI * 0.42;
  const handle = new THREE.Mesh(g.toolHandle, sharedWoodMat);
  handle.position.y = 0.08;
  const headTool = new THREE.Mesh(g.malletHead, role === 'builder' ? sharedIronMat : sharedWoodMat);
  headTool.position.y = 0.20;
  toolProp.add(handle, headTool);
  toolProp.visible = false;
  rightA.elbow.add(toolProp);

  // --- Sculpted Head, Facial Features, Hairstyle & Hat ---
  const head = new THREE.Group();
  head.position.y = 0.295;
  torso.add(head);

  const cranium = new THREE.Mesh(g.head, skinMat);
  cranium.castShadow = true;
  head.add(cranium);

  // Subtle nose, eyes & ears
  const nose = new THREE.Mesh(g.nose, skinMat);
  nose.position.set(0, -0.008, 0.095);
  const eyeL = new THREE.Mesh(g.eye, sharedEyeMat);
  eyeL.position.set(-0.036, 0.006, 0.088);
  const eyeR = new THREE.Mesh(g.eye, sharedEyeMat);
  eyeR.position.set(0.036, 0.006, 0.088);
  const earL = new THREE.Mesh(g.ear, skinMat);
  earL.position.set(-0.094, -0.005, 0);
  const earR = new THREE.Mesh(g.ear, skinMat);
  earR.position.set(0.094, -0.005, 0);
  head.add(nose, eyeL, eyeR, earL, earR);

  // Sculpted Hairstyles (6 genuine geometric silhouettes!)
  const crown = new THREE.Mesh(g.hairCrown, hairMat);
  crown.position.set(0, 0.012, -0.008);
  crown.rotation.x = -0.18;
  head.add(crown);

  if (appearance.hairStyle === 'bun') {
    const bun = new THREE.Mesh(g.hairBun, hairMat);
    bun.position.set(0, 0.055, -0.098);
    head.add(bun);
  } else if (appearance.hairStyle === 'bob' || appearance.hairStyle === 'wavy') {
    const back = new THREE.Mesh(g.hairBobBack, hairMat);
    back.position.set(0, -0.018, -0.01);
    back.rotation.y = Math.PI;
    head.add(back);
  } else if (appearance.hairStyle === 'braids') {
    const bL = new THREE.Mesh(g.hairBraid, hairMat);
    bL.position.set(-0.088, -0.045, -0.025);
    bL.rotation.z = 0.14;
    const bR = new THREE.Mesh(g.hairBraid, hairMat);
    bR.position.set(0.088, -0.045, -0.025);
    bR.rotation.z = -0.14;
    head.add(bL, bR);
  } else if (appearance.hairStyle === 'curly') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 1.4 - Math.PI * 0.7;
      const curl = new THREE.Mesh(g.hairCurl, hairMat);
      curl.position.set(Math.sin(a) * 0.085, 0.048, -Math.cos(a) * 0.075 - 0.015);
      head.add(curl);
    }
  }

  // Headwear variations
  if (appearance.hatStyle === 'straw') {
    const hat = new THREE.Mesh(g.strawHat, sharedStrawMat);
    hat.position.set(0, 0.052, -0.005);
    hat.rotation.x = -0.08;
    hat.castShadow = true;
    head.add(hat);
  } else if (appearance.hatStyle === 'hood') {
    const hood = new THREE.Mesh(g.clothCap, accentMat);
    hood.scale.set(1.12, 1.18, 1.18);
    hood.position.set(0, 0.01, -0.018);
    head.add(hood);
  } else if (appearance.hatStyle === 'cap') {
    const cap = new THREE.Mesh(g.clothCap, accentMat);
    cap.position.set(0, 0.028, 0);
    head.add(cap);
  } else if (appearance.hatStyle === 'headband') {
    const band = new THREE.Mesh(g.headband, accentMat);
    band.position.set(0, 0.045, 0);
    band.rotation.x = -0.12;
    head.add(band);
  } else if (appearance.hatStyle === 'hardhat') {
    const hh = new THREE.Mesh(g.hardhat, sharedHardhatMat);
    hh.position.set(0, 0.03, -0.004);
    hh.castShadow = true;
    head.add(hh);
  } else if (appearance.hatStyle === 'visor') {
    const vz = new THREE.Mesh(g.visor, sharedVisorMat);
    vz.position.set(0, 0.018, 0.004);
    head.add(vz);
  }

  // --- Visibly Carried Resource Objects (wood logs, stone block, food sack) ---
  const carryGroup = new THREE.Group();
  carryGroup.position.set(0, 0.03, 0.175);
  carryGroup.visible = false;
  torso.add(carryGroup);

  const carryWood = new THREE.Group();
  const log1 = new THREE.Mesh(g.woodLog, sharedWoodMat);
  const log2 = new THREE.Mesh(g.woodLog, sharedWoodMat);
  log2.position.set(0, 0.042, 0.022);
  const log3 = new THREE.Mesh(g.woodLog, sharedWoodMat);
  log3.position.set(0, 0.042, -0.022);
  carryWood.add(log1, log2, log3);
  carryGroup.add(carryWood);

  const carryStone = new THREE.Mesh(g.stoneBlock, sharedStoneMat);
  carryGroup.add(carryStone);

  const carryFood = new THREE.Mesh(g.foodSack, sharedFoodMat);
  carryGroup.add(carryFood);

  const carryCrate = new THREE.Mesh(g.cargoCrate, CARGO_MATERIALS.clay);
  carryCrate.castShadow = true;
  carryGroup.add(carryCrate);

  return {
    root,
    hips,
    torso,
    head,
    leftShoulder: leftA.shoulder,
    leftElbow: leftA.elbow,
    rightShoulder: rightA.shoulder,
    rightElbow: rightA.elbow,
    leftHip: leftL.hip,
    leftKnee: leftL.knee,
    rightHip: rightL.hip,
    rightKnee: rightL.knee,
    carryGroup,
    carryWood,
    carryStone,
    carryFood,
    carryCrate,
    toolProp,
    selectRing,
    baseScaleY: baseScale,
    baseScaleXZ: baseScale * appearance.buildWidth,
    signature: appearanceSignature(appearance, role),
    ownedMaterials,
  };
}
