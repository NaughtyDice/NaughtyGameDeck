import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  GameGuestSignal,
  GameLaunchedPayload,
  GameSessionUpdate,
  GameViewBounds,
  GameViewLaunch,
  DeleteProfileResult,
  ApprovedNotice,
  ApprovedSyncResult,
  ImportHtmlResult,
  ImportProfileResult,
  LaunchResult,
  LibraryEntry,
  LocateHtmlResult,
  NgdConfig,
  OpenUrlResult,
  SafetyLimits,
  SetOfficialPageResult,
} from '../src/types/ngd';

const ngdAPI = {
  getConfig: () => ipcRenderer.invoke('ngd:get-config') as Promise<NgdConfig>,
  saveConfig: (config: NgdConfig) => ipcRenderer.invoke('ngd:save-config', config) as Promise<NgdConfig>,
  saveSafetyLimits: (limits: SafetyLimits) =>
    ipcRenderer.invoke('ngd:save-safety-limits', limits) as Promise<NgdConfig>,
  loadProfiles: () => ipcRenderer.invoke('ngd:load-profiles') as Promise<LibraryEntry[]>,
  locateLocalHtml: (profileId: string) =>
    ipcRenderer.invoke('ngd:locate-local-html', profileId) as Promise<LocateHtmlResult>,
  unlinkLocalHtml: (profileId: string) =>
    ipcRenderer.invoke('ngd:unlink-local-html', profileId) as Promise<LibraryEntry[]>,
  setHandsFree: (profileId: string, enabled: boolean) =>
    ipcRenderer.invoke('ngd:set-hands-free', profileId, enabled) as Promise<LibraryEntry[]>,
  openOfficialUrl: (profileId: string) =>
    ipcRenderer.invoke('ngd:open-official-url', profileId) as Promise<OpenUrlResult>,
  setOfficialPage: (profileId: string, url: string) =>
    ipcRenderer.invoke('ngd:set-official-page', profileId, url) as Promise<SetOfficialPageResult>,
  deleteCustomProfile: (profileId: string) =>
    ipcRenderer.invoke('ngd:delete-custom-profile', profileId) as Promise<DeleteProfileResult>,
  setStarterOfficialUrl: (profileId: string, url: string) =>
    ipcRenderer.invoke('ngd:set-starter-url', profileId, url) as Promise<SetOfficialPageResult>,
  approveStarterProfile: (profileId: string) =>
    ipcRenderer.invoke('ngd:approve-starter-profile', profileId) as Promise<SetOfficialPageResult>,
  removeStarterProfile: (profileId: string) =>
    ipcRenderer.invoke('ngd:remove-starter-profile', profileId) as Promise<DeleteProfileResult>,
  launchGame: (profileId: string) => ipcRenderer.invoke('ngd:launch-game', profileId) as Promise<LaunchResult>,
  importCustomProfile: () => ipcRenderer.invoke('ngd:import-profile') as Promise<ImportProfileResult>,
  addLocalGame: () => ipcRenderer.invoke('ngd:add-local-game') as Promise<ImportHtmlResult>,
  isMaintainerMode: () => ipcRenderer.invoke('ngd:is-maintainer-mode') as Promise<boolean>,
  isDevBuild: ipcRenderer.sendSync('ngd:is-dev-build') === true,
  openGameRequestForm: () => ipcRenderer.invoke('ngd:open-game-request') as Promise<OpenUrlResult>,
  syncApprovedProfiles: () => ipcRenderer.invoke('ngd:sync-approved-profiles') as Promise<ApprovedSyncResult>,
  takeApprovedNotice: () => ipcRenderer.invoke('ngd:take-approved-notice') as Promise<ApprovedNotice>,
  onApprovedSync: (callback: () => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('ngd:approved-sync', listener);
    return () => {
      ipcRenderer.removeListener('ngd:approved-sync', listener);
    };
  },
  setGameCoverImage: (profileId: string) =>
    ipcRenderer.invoke('ngd:set-game-cover', profileId) as Promise<SetOfficialPageResult>,
  clearGameCover: (profileId: string) =>
    ipcRenderer.invoke('ngd:clear-game-cover', profileId) as Promise<SetOfficialPageResult>,
  stopDesktopSession: () => ipcRenderer.invoke('ngd:stop-desktop-session') as Promise<void>,
  onDesktopHotkey: (callback: (stage: 0 | 1 | 2 | 3) => void) => {
    const listener = (_event: IpcRendererEvent, stage: 0 | 1 | 2 | 3) => {
      callback(stage);
    };
    ipcRenderer.on('ngd:desktop-hotkey', listener);
    return () => {
      ipcRenderer.removeListener('ngd:desktop-hotkey', listener);
    };
  },
  onDesktopExited: (callback: () => void) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('ngd:desktop-exited', listener);
    return () => {
      ipcRenderer.removeListener('ngd:desktop-exited', listener);
    };
  },
  toggleFavorite: (profileId: string) =>
    ipcRenderer.invoke('ngd:toggle-favorite', profileId) as Promise<LibraryEntry[]>,
  toggleIgnoreProfile: (profileId: string) =>
    ipcRenderer.invoke('ngd:toggle-ignore', profileId) as Promise<LibraryEntry[]>,
  onGameLaunched: (callback: (payload: GameLaunchedPayload) => void) => {
    const listener = (_event: IpcRendererEvent, payload: GameLaunchedPayload) => {
      callback(payload);
    };
    ipcRenderer.on('ngd:game-launched', listener);
    return () => {
      ipcRenderer.removeListener('ngd:game-launched', listener);
    };
  },
  openGameView: (profileId: string, handsFree: boolean, autoScrollSpeed: number) =>
    ipcRenderer.invoke('ngd:open-game-view', profileId, handsFree, autoScrollSpeed) as Promise<GameViewLaunch>,
  updateGameViewBounds: (bounds: GameViewBounds) =>
    ipcRenderer.invoke('ngd:update-game-bounds', bounds) as Promise<void>,
  updateGameSession: (update: GameSessionUpdate) =>
    ipcRenderer.invoke('ngd:update-game-session', update) as Promise<void>,
  closeGameView: () => ipcRenderer.invoke('ngd:close-game-view') as Promise<void>,
  onGameSignal: (callback: (signal: GameGuestSignal) => void) => {
    const listener = (_event: IpcRendererEvent, signal: GameGuestSignal) => {
      callback(signal);
    };
    ipcRenderer.on('ngd:game-signal', listener);
    return () => {
      ipcRenderer.removeListener('ngd:game-signal', listener);
    };
  },
};

contextBridge.exposeInMainWorld('ngdAPI', ngdAPI);
