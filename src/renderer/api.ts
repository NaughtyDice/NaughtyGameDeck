import {
  DEFAULT_NGD_CONFIG,
  sanitizeNgdConfig,
  sanitizeSafetyLimits,
  type DeleteProfileResult,
  type ApprovedNotice,
  type ApprovedSyncResult,
  type ImportHtmlResult,
  type ImportProfileResult,
  type LaunchResult,
  type LibraryEntry,
  type LocateHtmlResult,
  type NgdConfig,
  type OpenUrlResult,
  type SafetyLimits,
  type SetOfficialPageResult,
} from '../types/ngd';
import type { NgdAPI } from '../types/ngd-api';

const STORAGE_KEY = 'ngd-config';

function readLocalConfig(): NgdConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return structuredClone(DEFAULT_NGD_CONFIG);
    }
    return sanitizeNgdConfig(JSON.parse(raw) as unknown);
  } catch {
    return structuredClone(DEFAULT_NGD_CONFIG);
  }
}

function writeLocalConfig(config: NgdConfig): NgdConfig {
  const sanitized = sanitizeNgdConfig(config);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

const fallbackApi: NgdAPI = {
  async getConfig() {
    return readLocalConfig();
  },
  async saveConfig(config: NgdConfig) {
    return writeLocalConfig(config);
  },
  async saveSafetyLimits(limits: SafetyLimits) {
    const current = readLocalConfig();
    return writeLocalConfig({
      safetyLimits: {
        ...sanitizeSafetyLimits(limits),
        calibrated: true,
      },
      hud: current.hud,
      links: current.links,
    });
  },
  async loadProfiles(): Promise<LibraryEntry[]> {
    return [];
  },
  async locateLocalHtml(): Promise<LocateHtmlResult> {
    return { ok: false, error: 'CANCELLED' };
  },
  async unlinkLocalHtml(): Promise<LibraryEntry[]> {
    return [];
  },
  async setHandsFree(): Promise<LibraryEntry[]> {
    return [];
  },
  async openOfficialUrl(): Promise<OpenUrlResult> {
    return { ok: false, error: 'NOT_IN_LIBRARY' };
  },
  async setOfficialPage(): Promise<SetOfficialPageResult> {
    return { ok: false, error: 'Official pages can be saved from the Electron app.' };
  },
  async deleteCustomProfile(): Promise<DeleteProfileResult> {
    return { ok: false, error: 'Custom profiles can be removed from the Electron app.' };
  },
  async setStarterOfficialUrl(): Promise<SetOfficialPageResult> {
    return { ok: false, error: 'Profile URLs can be set from the Electron app.' };
  },
  async approveStarterProfile(): Promise<SetOfficialPageResult> {
    return { ok: false, error: 'Profiles can be published from the Electron app.' };
  },
  async removeStarterProfile(): Promise<DeleteProfileResult> {
    return { ok: false, error: 'Profiles can be removed from the Electron app.' };
  },
  async launchGame(profileId: string): Promise<LaunchResult> {
    return { ok: false, error: 'NOT_LINKED', profileId };
  },
  async importCustomProfile(): Promise<ImportProfileResult> {
    return { ok: false, error: 'Custom profiles can be imported from the Electron app.' };
  },
  async addLocalGame(): Promise<ImportHtmlResult> {
    return { ok: false, error: 'Local games can be added from the Electron app.' };
  },
  async isMaintainerMode(): Promise<boolean> {
    return false;
  },
  isDevBuild: false,
  async openGameRequestForm(): Promise<OpenUrlResult> {
    return { ok: false, error: 'INVALID_URL' };
  },
  async syncApprovedProfiles(): Promise<ApprovedSyncResult> {
    return {
      ok: false,
      added: 0,
      addedIds: [],
      localCatalog: false,
      skipped: false,
      error: 'Approved profiles can be checked from the Electron app.',
      entries: [],
    };
  },
  async takeApprovedNotice(): Promise<ApprovedNotice> {
    return { added: 0, addedIds: [] };
  },
  onApprovedSync() {
    return () => undefined;
  },
  async setGameCoverImage(): Promise<SetOfficialPageResult> {
    return { ok: false, error: 'Covers can be chosen from the Electron app.' };
  },
  async clearGameCover(): Promise<SetOfficialPageResult> {
    return { ok: false, error: 'Covers can be cleared from the Electron app.' };
  },
  async stopDesktopSession() {
    return undefined;
  },
  onDesktopHotkey() {
    return () => undefined;
  },
  onDesktopExited() {
    return () => undefined;
  },
  async toggleFavorite(): Promise<LibraryEntry[]> {
    return [];
  },
  async toggleIgnoreProfile(): Promise<LibraryEntry[]> {
    return [];
  },
  onGameLaunched() {
    return () => undefined;
  },
  async openGameView() {
    return { fileUrl: '', preloadUrl: '' };
  },
  async updateGameViewBounds() {
    return undefined;
  },
  async updateGameSession() {
    return undefined;
  },
  async closeGameView() {
    return undefined;
  },
  onGameSignal() {
    return () => undefined;
  },
};

export function getNgdApi(): NgdAPI {
  return window.ngdAPI ?? fallbackApi;
}
