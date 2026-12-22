import type { SeededRNG } from '@/core/rng';
import type {
  BiologicalSex,
  EraId,
  GarmentStyle,
  HairStyle,
  HatStyle,
  HistoricalPersonRecord,
  HouseholdData,
  LifeStage,
  StructureData,
  VillagerAppearance,
  VillagerData,
  VillagerRole,
  VillagerSkills,
} from '@/core/types';

export const FOUNDER_PROFILES: ReadonlyArray<{
  name: string;
  sex: BiologicalSex;
  age: number;
  role: VillagerRole;
}> = [
  { name: 'Mara', sex: 'female', age: 24, role: 'forager' },
  { name: 'Kael', sex: 'male', age: 26, role: 'builder' },
  { name: 'Cora', sex: 'female', age: 22, role: 'forager' },
  { name: 'Alden', sex: 'male', age: 29, role: 'builder' },
  { name: 'Lina', sex: 'female', age: 27, role: 'scout' },
  { name: 'Rowan', sex: 'male', age: 23, role: 'forager' },
  { name: 'Nora', sex: 'female', age: 31, role: 'builder' },
  { name: 'Bram', sex: 'male', age: 25, role: 'forager' },
  { name: 'Sera', sex: 'female', age: 20, role: 'forager' },
  { name: 'Toren', sex: 'male', age: 33, role: 'scout' },
];

export const DESCENDANT_MALE_NAMES = [
  'Ewan', 'Garrick', 'Ivor', 'Milo', 'Orin', 'Quinn', 'Vane', 'Zane', 'Cael', 'Finn',
  'Hal', 'Arlo', 'Dorian', 'Leif', 'Soren', 'Jude', 'Silas', 'Cassian', 'Emrys', 'Theo',
  'Bastian', 'Corin', 'Evander', 'Lucian', 'Oren', 'Ronan', 'Stellan', 'Torin',
];

export const DESCENDANT_FEMALE_NAMES = [
  'Dalia', 'Faye', 'Hana', 'Juno', 'Pia', 'Una', 'Wren', 'Yara', 'Bryn', 'Elin',
  'Greta', 'Iris', 'Lyra', 'Maeve', 'Talia', 'Vera', 'Zora', 'Ayla', 'Cleo', 'Esme',
  'Freya', 'Isolde', 'Maren', 'Nadia', 'Rhea', 'Sylvie', 'Thea', 'Vesper',
];

export const ERA_TUNIC_PALETTES: Record<EraId, string[]> = {
  founding: ['#8C6F52', '#7E6A4F', '#9A7D5B', '#6E5E49', '#A18462'],
  agricultural: ['#4B728A', '#8F4D3E', '#577351', '#A67C46', '#7A5B78', '#4A786D'],
  settlements: ['#3E637B', '#8E493C', '#4E6B4A', '#9A7342', '#6C516C', '#8C5B3E'],
  kingdoms: ['#355878', '#8B3E3A', '#446852', '#9C783B', '#5F4870', '#2F6563'],
  industrial: ['#46535E', '#6B5246', '#3E4D59', '#735F4D', '#525A61', '#5D4842'],
  modern: ['#3D6582', '#526B78', '#487368', '#7C6254', '#5A6275', '#3B596A'],
  tomorrow: ['#E4E2DA', '#52939E', '#D5D8CE', '#4D8A7C', '#C8D6D8', '#6AA39B'],
};

export const SKIN_PALETTE = ['#E4B696', '#D49E7A', '#B87E5C', '#8E5C42', '#EAC4A8', '#C68D6B'];
export const HAIR_PALETTE = ['#2A221E', '#4C3628', '#7A5234', '#A47646', '#1F1E22', '#613826'];
export const ELDER_HAIR_PALETTE = ['#C8C5BE', '#DCDAD3', '#A8A59E'];
export const TROUSER_PALETTE = ['#3D434A', '#4D4239', '#38463D', '#4A3D3B', '#2F363D'];
export const ACCENT_PALETTE = ['#D4C19C', '#C28B5A', '#7A968A', '#B86E56', '#8FA477', '#C9A86A'];
export const HAIR_STYLES: HairStyle[] = ['crop', 'bob', 'bun', 'braids', 'wavy', 'curly'];

export function computeLifeStage(ageYears: number): LifeStage {
  if (ageYears < 3.5) return 'infant';
  if (ageYears < 11.5) return 'child';
  if (ageYears < 17.5) return 'adolescent';
  if (ageYears < 56) return 'adult';
  return 'elder';
}

export function getLifeStageScale(ageYears: number, stage: LifeStage): number {
  if (stage === 'infant') return 0.46 + (ageYears / 3.5) * 0.14;
  if (stage === 'child') return 0.60 + ((ageYears - 3.5) / 8.0) * 0.22;
  if (stage === 'adolescent') return 0.82 + ((ageYears - 11.5) / 6.0) * 0.18;
  if (stage === 'elder') return 0.95;
  return 1.0;
}

export function chooseAppearanceForEra(
  rng: SeededRNG,
  era: EraId,
  role: VillagerRole,
  sex: BiologicalSex,
  parentA?: VillagerAppearance,
  parentB?: VillagerAppearance
): VillagerAppearance {
  const palette = ERA_TUNIC_PALETTES[era] ?? ERA_TUNIC_PALETTES.founding;
  const skinColor =
    parentA && parentB
      ? rng.chance(0.45)
        ? parentA.skinColor
        : rng.chance(0.8)
        ? parentB.skinColor
        : rng.pick(SKIN_PALETTE)
      : rng.pick(SKIN_PALETTE);
  const hairColor =
    parentA && parentB
      ? rng.chance(0.45)
        ? parentA.originalHairColor ?? parentA.hairColor
        : rng.chance(0.8)
        ? parentB.originalHairColor ?? parentB.hairColor
        : rng.pick(HAIR_PALETTE)
      : rng.pick(HAIR_PALETTE);

  let garmentStyle: GarmentStyle = 'tunic';
  if (era === 'tomorrow') garmentStyle = 'tomorrow';
  else if (era === 'modern') garmentStyle = 'modern';
  else if (era === 'industrial') garmentStyle = 'workwear';
  else if (role === 'builder' || role === 'craftsman' || role === 'miner') garmentStyle = 'apron';
  else if (role === 'scout') garmentStyle = 'cloak';
  else if (sex === 'female' && rng.chance(0.48)) garmentStyle = 'skirt';

  let hatStyle: HatStyle = 'none';
  if (era === 'tomorrow' && (role === 'engineer' || role === 'researcher')) hatStyle = 'visor';
  else if (era === 'industrial' && (role === 'miner' || role === 'engineer' || role === 'builder')) hatStyle = 'hardhat';
  else if (role === 'farmer') hatStyle = 'straw';
  else if (role === 'scout') hatStyle = rng.chance(0.6) ? 'hood' : 'cap';
  else if (role === 'builder' || role === 'craftsman') hatStyle = rng.chance(0.5) ? 'cap' : 'headband';

  return {
    tunicColor: rng.pick(palette),
    accentColor: rng.pick(ACCENT_PALETTE),
    trouserColor: era === 'tomorrow' ? '#51636B' : rng.pick(TROUSER_PALETTE),
    hairColor,
    originalHairColor: hairColor,
    skinColor,
    hairStyle: rng.pick(HAIR_STYLES),
    garmentStyle,
    hatStyle,
    heightScale: rng.range(0.93, 1.08),
    buildWidth: rng.range(0.93, 1.07),
  };
}

export function createEmptySkills(rng?: SeededRNG, base = 0.08): VillagerSkills {
  return {
    farming: base + (rng ? rng.range(0, 0.12) : 0),
    building: base + (rng ? rng.range(0, 0.12) : 0),
    crafting: base + (rng ? rng.range(0, 0.08) : 0),
    mining: base + (rng ? rng.range(0, 0.08) : 0),
    research: base + (rng ? rng.range(0, 0.1) : 0),
    medicine: base + (rng ? rng.range(0, 0.06) : 0),
  };
}

export function createArchiveRecordFromVillager(v: VillagerData): HistoricalPersonRecord {
  return {
    id: v.id,
    name: v.name,
    sex: v.sex,
    isFounder: v.isFounder,
    generation: v.generation,
    founderIds: [...v.founderIds],
    birthYear: v.birthYear,
    deathYear: v.deathYear,
    deathCause: v.deathCause,
    motherId: v.motherId,
    fatherId: v.fatherId,
    partnerId: v.partnerId,
    childIds: [...v.childIds],
    householdId: v.householdId,
    peakRole: v.role,
    appearance: { ...v.appearance },
    notableEvents: v.history.slice(0, 6).map((h) => `Year ${h.year ?? h.day}: ${h.text}`),
  };
}

export function syncArchiveRecord(archive: Map<string, HistoricalPersonRecord>, v: VillagerData): void {
  const existing = archive.get(v.id);
  if (!existing) {
    archive.set(v.id, createArchiveRecordFromVillager(v));
    return;
  }
  existing.deathYear = v.deathYear;
  existing.deathCause = v.deathCause;
  existing.partnerId = v.partnerId;
  existing.childIds = [...v.childIds];
  existing.householdId = v.householdId;
  if (v.role !== 'child_dependent') {
    existing.peakRole = v.role;
  }
  existing.notableEvents = v.history.slice(0, 6).map((h) => `Year ${h.year ?? h.day}: ${h.text}`);
}

/**
 * Selects an adaptive profession for an adult citizen based on discovered technologies,
 * operational facilities, individual skills/education, and current community shortages.
 */
export function chooseAdaptiveProfession(
  v: VillagerData,
  discovered: Set<string>,
  structures: StructureData[],
  livingAdults: VillagerData[],
  localFood: number,
  rng: SeededRNG
): VillagerRole {
  if (v.lifeStage === 'infant' || v.lifeStage === 'child') return 'child_dependent';

  const counts: Record<VillagerRole, number> = {
    child_dependent: 0,
    forager: 0,
    builder: 0,
    farmer: 0,
    scout: 0,
    craftsman: 0,
    miner: 0,
    engineer: 0,
    researcher: 0,
    healer: 0,
  };
  for (const a of livingAdults) {
    if (a.id !== v.id && a.status === 'alive') counts[a.role] = (counts[a.role] ?? 0) + 1;
  }

  const total = Math.max(1, livingAdults.length);
  const hasFarms = structures.some((s) => (s.kind === 'farm' || s.kind === 'vertical_farm') && s.state !== 'ruined');
  const hasWorkshop = structures.some((s) => (s.kind === 'workshop' || s.kind === 'smithy') && s.state !== 'ruined');
  const hasMineOrOre = discovered.has('copper_working') || discovered.has('iron_metallurgy') || discovered.has('steam_power');
  const hasIndustrial = structures.some(
    (s) => (s.kind === 'factory' || s.kind === 'power_plant' || s.kind === 'water_treatment' || s.kind === 'solar_spire') && s.state !== 'ruined'
  );
  const hasAcademy = structures.some(
    (s) => (s.kind === 'school' || s.kind === 'library' || s.kind === 'university') && s.state !== 'ruined'
  );
  const hasClinic = structures.some((s) => (s.kind === 'clinic' || s.kind === 'hospital') && s.state !== 'ruined');

  // Ensure food producers exist first!
  if (discovered.has('crop_cultivation') && (hasFarms || localFood < total * 1.8)) {
    if (counts.farmer < Math.max(2, Math.ceil(total * 0.28))) return 'farmer';
  } else if (!discovered.has('crop_cultivation')) {
    if (counts.forager < Math.max(4, Math.ceil(total * 0.45))) return 'forager';
  }

  // Always maintain builders for growth & repair
  if (counts.builder < Math.max(2, Math.ceil(total * 0.20))) return 'builder';

  if (hasClinic && discovered.has('civic_sanitation') && counts.healer < Math.max(1, Math.floor(total * 0.08))) {
    return 'healer';
  }
  if (hasAcademy && discovered.has('formal_education') && counts.researcher < Math.max(1, Math.ceil(total * 0.14))) {
    return 'researcher';
  }
  if (hasIndustrial && discovered.has('steam_power') && counts.engineer < Math.max(1, Math.ceil(total * 0.12))) {
    return 'engineer';
  }
  if (hasMineOrOre && counts.miner < Math.max(1, Math.ceil(total * 0.12))) {
    return 'miner';
  }
  if (hasWorkshop && discovered.has('masonry') && counts.craftsman < Math.max(1, Math.ceil(total * 0.12))) {
    return 'craftsman';
  }
  if (counts.scout < Math.max(1, Math.floor(total * 0.08))) {
    return 'scout';
  }

  if (discovered.has('crop_cultivation')) {
    return rng.chance(0.5) ? 'farmer' : 'builder';
  }
  return rng.chance(0.6) ? 'forager' : 'builder';
}

export function computeExpectedLifespanYears(
  discovered: Set<string>,
  hasClinic: boolean,
  hasHospital: boolean,
  waterQuality: number,
  pollution: number
): number {
  let span = 60;
  if (discovered.has('crop_cultivation')) span += 3;
  if (discovered.has('civic_sanitation')) span += 6;
  if (hasClinic) span += 4;
  if (discovered.has('modern_medicine')) span += 9;
  if (hasHospital) span += 5;
  if (discovered.has('planetary_harmony')) span += 6;

  // Environmental & water modifiers
  span += ((waterQuality - 70) / 30) * 3.5;
  span -= (pollution / 100) * 9.5;
  return Math.max(46, Math.min(94, span));
}

export function pickHouseholdSurname(a: VillagerData, b: VillagerData): string {
  return `${a.name} & ${b.name}`;
}

export function findHouseholdForPair(
  households: HouseholdData[],
  aId: string,
  bId: string
): HouseholdData | undefined {
  return households.find((h) => h.memberIds.includes(aId) || h.memberIds.includes(bId));
}
