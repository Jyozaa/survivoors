import { create } from 'zustand';
import type {
  GameSettings,
  JournalEntry,
  SelectionTarget,
  SimSummary,
  ToolId,
} from '@/core/types';
import { loadSettings, saveSettings, type SaveMetaInfo } from '@/persistence/saveSystem';

export interface ToolParams {
  impactRadius: number;
  impactStrength: number;
  carveRadius: number;
  carveStrength: number;
  rainRadius: number;
  quakeRadius: number;
  quakeIntensity: number;
  volcanoIntensity: number;
}

export interface ToastNotice {
  id: number;
  title: string;
  detail?: string;
}

interface GameUIState {
  ready: boolean;
  webglError: string | null;
  activeTool: ToolId;
  toolParams: ToolParams;
  summary: SimSummary | null;
  journal: JournalEntry[];
  unreadJournalCount: number;
  selection: SelectionTarget | null;
  followingVillagerId: string | null;
  observationMode: boolean;
  journalOpen: boolean;
  settingsOpen: boolean;
  worldMenuOpen: boolean;
  resetConfirmOpen: boolean;
  hintDismissed: boolean;
  settings: GameSettings;
  saveMeta: SaveMetaInfo;
  toast: ToastNotice | null;

  setReady: (ready: boolean) => void;
  setWebglError: (err: string | null) => void;
  setActiveTool: (tool: ToolId) => void;
  setToolParam: <K extends keyof ToolParams>(key: K, val: ToolParams[K]) => void;
  setSummary: (summary: SimSummary) => void;
  setJournal: (entries: JournalEntry[], markUnread?: boolean) => void;
  setSelection: (sel: SelectionTarget | null) => void;
  setFollowingVillagerId: (id: string | null) => void;
  setObservationMode: (obs: boolean) => void;
  setJournalOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setWorldMenuOpen: (open: boolean) => void;
  setResetConfirmOpen: (open: boolean) => void;
  dismissHint: () => void;
  updateSettings: (patch: Partial<GameSettings>) => void;
  setSaveMeta: (meta: SaveMetaInfo) => void;
  showToast: (title: string, detail?: string) => void;
  clearToast: () => void;
}

let toastSeq = 0;

export const useGameStore = create<GameUIState>((set) => ({
  ready: false,
  webglError: null,
  activeTool: 'inspect',
  toolParams: {
    impactRadius: 4.5,
    impactStrength: 0.72,
    carveRadius: 3.2,
    carveStrength: 0.75,
    rainRadius: 8.5,
    quakeRadius: 14,
    quakeIntensity: 0.72,
    volcanoIntensity: 0.75,
  },
  summary: null,
  journal: [],
  unreadJournalCount: 0,
  selection: null,
  followingVillagerId: null,
  observationMode: false,
  journalOpen: false,
  settingsOpen: false,
  worldMenuOpen: false,
  resetConfirmOpen: false,
  hintDismissed: false,
  settings: loadSettings(),
  saveMeta: { exists: false },
  toast: null,

  setReady: (ready) => set({ ready }),
  setWebglError: (webglError) => set({ webglError }),
  setActiveTool: (activeTool) => set({ activeTool }),
  setToolParam: (key, val) =>
    set((s) => ({ toolParams: { ...s.toolParams, [key]: val } })),
  setSummary: (summary) => set({ summary }),
  setJournal: (entries, markUnread = false) =>
    set((s) => ({
      journal: entries,
      unreadJournalCount:
        markUnread && !s.journalOpen ? s.unreadJournalCount + 1 : s.journalOpen ? 0 : s.unreadJournalCount,
    })),
  setSelection: (selection) => set({ selection }),
  setFollowingVillagerId: (followingVillagerId) => set({ followingVillagerId }),
  setObservationMode: (observationMode) =>
    set({
      observationMode,
      journalOpen: false,
      settingsOpen: false,
      worldMenuOpen: false,
    }),
  setJournalOpen: (journalOpen) =>
    set((s) => ({
      journalOpen,
      settingsOpen: journalOpen ? false : s.settingsOpen,
      worldMenuOpen: journalOpen ? false : s.worldMenuOpen,
      unreadJournalCount: journalOpen ? 0 : s.unreadJournalCount,
    })),
  setSettingsOpen: (settingsOpen) =>
    set((s) => ({
      settingsOpen,
      journalOpen: settingsOpen ? false : s.journalOpen,
      worldMenuOpen: settingsOpen ? false : s.worldMenuOpen,
    })),
  setWorldMenuOpen: (worldMenuOpen) => set({ worldMenuOpen }),
  setResetConfirmOpen: (resetConfirmOpen) =>
    set({ resetConfirmOpen, worldMenuOpen: false }),
  dismissHint: () => set({ hintDismissed: true }),
  updateSettings: (patch) =>
    set((s) => {
      const next = { ...s.settings, ...patch };
      saveSettings(next);
      return { settings: next };
    }),
  setSaveMeta: (saveMeta) => set({ saveMeta }),
  showToast: (title, detail) =>
    set({ toast: { id: ++toastSeq, title, detail } }),
  clearToast: () => set({ toast: null }),
}));
