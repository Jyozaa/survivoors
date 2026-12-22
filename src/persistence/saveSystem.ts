import { DEFAULT_SETTINGS, type GameSettings } from '@/core/types';
import type { WorldSavePayload } from '@/simulation/SimulationEngine';

const DB_NAME = 'survivoors_storage_v1';
const STORE_NAME = 'saves';
const SAVE_KEY = 'sleeping_mountain_slot_v3';
const LEGACY_V2_KEY = 'sleeping_mountain_slot_v2';
const LEGACY_SAVE_KEY = 'sleeping_mountain_slot_1';
const SETTINGS_KEY = 'survivoors_settings_v1';
const FALLBACK_SAVE_KEY = 'survivoors_save_fallback_v3';

export interface SaveMetaInfo {
  exists: boolean;
  savedAt?: string;
  day?: number;
  populationAlive?: number;
}

function openDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveWorldSnapshot(payload: WorldSavePayload): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const db = await openDB();
    if (db) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(payload, SAVE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return { ok: true };
    }
    // Fallback to localStorage if IDB is unavailable
    localStorage.setItem(FALLBACK_SAVE_KEY, JSON.stringify(payload));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to write local save snapshot.',
    };
  }
}

export async function loadWorldSnapshot(): Promise<
  { ok: true; payload: WorldSavePayload } | { ok: false; error: string }
> {
  try {
    const db = await openDB();
    if (db) {
      const result = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(SAVE_KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (result) {
        db.close();
        return { ok: true, payload: result as WorldSavePayload };
      }
      // Check preserved legacy v2/v1 saves without ever deleting them
      const legacyV2 = await new Promise<unknown>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(LEGACY_V2_KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
      if (legacyV2) {
        db.close();
        return { ok: true, payload: legacyV2 as WorldSavePayload };
      }
      const legacy = await new Promise<unknown>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(LEGACY_SAVE_KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
      db.close();
      if (legacy) {
        return { ok: true, payload: legacy as WorldSavePayload };
      }
    }
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FALLBACK_SAVE_KEY) : null;
    if (!raw) {
      return { ok: false, error: 'No saved world found in this browser yet.' };
    }
    const parsed = JSON.parse(raw) as WorldSavePayload;
    return { ok: true, payload: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to read local save data.',
    };
  }
}

export async function getSaveMeta(): Promise<SaveMetaInfo> {
  const res = await loadWorldSnapshot();
  if (!res.ok) return { exists: false };
  const alive =
    res.payload.civilization?.villagers?.filter((v) => v.status !== 'deceased').length ?? 0;
  return {
    exists: true,
    savedAt: res.payload.savedAt,
    day: res.payload.day,
    populationAlive: alive,
  };
}

export function loadSettings(): GameSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }
  } catch {
    // Ignore storage quota errors
  }
}
