import { create } from 'zustand';
import type {
  GameSettings,
  JournalEntry,
  ScenarioMode,
  SelectionTarget,
  SimSummary,
  ToolId,
} from '@/core/types';
import { loadSettings, saveSettings, type SaveMetaInfo } from '@/persistence/saveSystem';

export interface ToolParams {
  terraformMode: 'raise' | 'lower';
  terraformRadius: number;
  terraformStrength: number;
  nurtureRadius: number;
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
  progressionOpen: boolean;
  demographicsOpen: boolean;
  journalOpen: boolean;
  settingsOpen: boolean;
  worldMenuOpen: boolean;
  resetConfirmOpen: boolean;
  pendingResetMode: ScenarioMode;
  familyTreePersonId: string | null;
  extinctionModalDismissed: boolean;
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
  setProgressionOpen: (open: boolean) => void;
  setDemographicsOpen: (open: boolean) => void;
  setJournalOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setWorldMenuOpen: (open: boolean) => void;
  setResetConfirmOpen: (open: boolean, mode?: ScenarioMode) => void;
  setPendingResetMode: (mode: ScenarioMode) => void;
  setFamilyTreePersonId: (personId: string | null) => void;
  setExtinctionModalDismissed: (dismissed: boolean) => void;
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
    terraformMode: 'raise',
    terraformRadius: 4.5,
    terraformStrength: 0.7,
    nurtureRadius: 6.5,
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
  progressionOpen: false,
  demographicsOpen: false,
  journalOpen: false,
  settingsOpen: false,
  worldMenuOpen: false,
  resetConfirmOpen: false,
  pendingResetMode: 'campaign',
  familyTreePersonId: null,
  extinctionModalDismissed: false,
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
      progressionOpen: false,
      demographicsOpen: false,
      journalOpen: false,
      settingsOpen: false,
      worldMenuOpen: false,
    }),
  setProgressionOpen: (progressionOpen) =>
    set((s) => ({
      progressionOpen,
      demographicsOpen: progressionOpen ? false : s.demographicsOpen,
      journalOpen: progressionOpen ? false : s.journalOpen,
      settingsOpen: progressionOpen ? false : s.settingsOpen,
      worldMenuOpen: progressionOpen ? false : s.worldMenuOpen,
    })),
  setDemographicsOpen: (demographicsOpen) =>
    set((s) => ({
      demographicsOpen,
      progressionOpen: demographicsOpen ? false : s.progressionOpen,
      journalOpen: demographicsOpen ? false : s.journalOpen,
      settingsOpen: demographicsOpen ? false : s.settingsOpen,
      worldMenuOpen: demographicsOpen ? false : s.worldMenuOpen,
    })),
  setJournalOpen: (journalOpen) =>
    set((s) => ({
      journalOpen,
      progressionOpen: journalOpen ? false : s.progressionOpen,
      demographicsOpen: journalOpen ? false : s.demographicsOpen,
      settingsOpen: journalOpen ? false : s.settingsOpen,
      worldMenuOpen: journalOpen ? false : s.worldMenuOpen,
      unreadJournalCount: journalOpen ? 0 : s.unreadJournalCount,
    })),
  setSettingsOpen: (settingsOpen) =>
    set((s) => ({
      settingsOpen,
      progressionOpen: settingsOpen ? false : s.progressionOpen,
      demographicsOpen: settingsOpen ? false : s.demographicsOpen,
      journalOpen: settingsOpen ? false : s.journalOpen,
      worldMenuOpen: settingsOpen ? false : s.worldMenuOpen,
    })),
  setWorldMenuOpen: (worldMenuOpen) => set({ worldMenuOpen }),
  setResetConfirmOpen: (resetConfirmOpen, mode) =>
    set((s) => ({
      resetConfirmOpen,
      pendingResetMode: mode ?? s.pendingResetMode,
      worldMenuOpen: false,
    })),
  setPendingResetMode: (pendingResetMode) => set({ pendingResetMode }),
  setFamilyTreePersonId: (familyTreePersonId) => set({ familyTreePersonId }),
  setExtinctionModalDismissed: (extinctionModalDismissed) => set({ extinctionModalDismissed }),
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
