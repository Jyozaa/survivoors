import type { EraId, JournalCategory, JournalCause, JournalEntry } from './types';

export function formatSimTime(timeOfDay: number): string {
  const totalMinutes = Math.floor((((timeOfDay % 1) + 1) % 1) * 24 * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export class ChronicleJournal {
  private entries: JournalEntry[] = [];
  private lastTypeTick = new Map<string, number>();
  private counter = 0;
  private maxEntries = 180;

  record(params: {
    tick: number;
    day: number;
    year?: number;
    era?: EraId;
    category?: JournalCategory;
    timeOfDay: number;
    type: string;
    title: string;
    detail: string;
    cause: JournalCause;
    worldX?: number;
    worldZ?: number;
    personIds?: string[];
    structureId?: string;
    minIntervalTicks?: number;
  }): JournalEntry | null {
    const cooldown = params.minIntervalTicks ?? 100;
    const prevTick = this.lastTypeTick.get(params.type);
    if (prevTick !== undefined && cooldown > 0 && params.tick - prevTick < cooldown) {
      return null;
    }
    this.lastTypeTick.set(params.type, params.tick);

    const entry: JournalEntry = {
      id: `evt-${++this.counter}-${params.tick}`,
      tick: params.tick,
      day: params.day,
      year: params.year ?? 1,
      era: params.era ?? 'founding',
      category: params.category,
      timeOfDay: formatSimTime(params.timeOfDay),
      type: params.type,
      title: params.title,
      detail: params.detail,
      cause: params.cause,
      worldX: params.worldX,
      worldZ: params.worldZ,
      personIds: params.personIds,
      structureId: params.structureId,
    };

    this.entries.unshift(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
    return entry;
  }

  getEntries(): JournalEntry[] {
    return this.entries.slice();
  }

  serialize(): JournalEntry[] {
    return this.entries.slice();
  }

  restore(entries: JournalEntry[]): void {
    this.entries = entries.slice(0, this.maxEntries).map((e) => ({
      ...e,
      year: e.year ?? 1,
      era: e.era ?? 'founding',
    }));
    this.lastTypeTick.clear();
    this.counter = entries.length;
    for (const e of this.entries) {
      const prev = this.lastTypeTick.get(e.type);
      if (prev === undefined || e.tick > prev) {
        this.lastTypeTick.set(e.type, e.tick);
      }
    }
  }

  clear(): void {
    this.entries = [];
    this.lastTypeTick.clear();
    this.counter = 0;
  }
}
