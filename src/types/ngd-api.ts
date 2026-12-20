import type {
  GameLaunchedPayload,
  ApprovedNotice,
  ApprovedSyncResult,
  ImportHtmlResult,
  ImportProfileResult,
  LaunchResult,
  LibraryEntry,
  GameGuestSignal,
  GameSessionUpdate,
  GameViewBounds,
  GameViewLaunch,
  DeleteProfileResult,
  LocateHtmlResult,
  NgdConfig,
  OpenUrlResult,
  SetOfficialPageResult,
  SafetyLimits,
} from './ngd';

export interface NgdAPI {
  getConfig: () => Promise<NgdConfig>;
  saveConfig: (config: NgdConfig) => Promise<NgdConfig>;
  saveSafetyLimits: (limits: SafetyLimits) => Promise<NgdConfig>;
  loadProfiles: () => Promise<LibraryEntry[]>;
  locateLocalHtml: (profileId: string) => Promise<LocateHtmlResult>;
  unlinkLocalHtml: (profileId: string) => Promise<LibraryEntry[]>;
  setHandsFree: (profileId: string, enabled: boolean) => Promise<LibraryEntry[]>;
  openOfficialUrl: (profileId: string) => Promise<OpenUrlResult>;
  setOfficialPage: (profileId: string, url: string) => Promise<SetOfficialPageResult>;
  deleteCustomProfile: (profileId: string) => Promise<DeleteProfileResult>;
  setStarterOfficialUrl: (profileId: string, url: string) => Promise<SetOfficialPageResult>;
  approveStarterProfile: (profileId: string) => Promise<SetOfficialPageResult>;
  removeStarterProfile: (profileId: string) => Promise<DeleteProfileResult>;
  launchGame: (profileId: string) => Promise<LaunchResult>;
  importCustomProfile: () => Promise<ImportProfileResult>;
  addLocalGame: () => Promise<ImportHtmlResult>;
  isMaintainerMode: () => Promise<boolean>;
  isDevBuild: boolean;
  openGameRequestForm: () => Promise<OpenUrlResult>;
  syncApprovedProfiles: () => Promise<ApprovedSyncResult>;
  takeApprovedNotice: () => Promise<ApprovedNotice>;
  onApprovedSync: (callback: () => void) => () => void;
  setGameCoverImage: (profileId: string) => Promise<SetOfficialPageResult>;
  clearGameCover: (profileId: string) => Promise<SetOfficialPageResult>;
  stopDesktopSession: () => Promise<void>;
  onDesktopHotkey: (callback: (stage: 0 | 1 | 2 | 3) => void) => () => void;
  onDesktopExited: (callback: () => void) => () => void;
  toggleFavorite: (profileId: string) => Promise<LibraryEntry[]>;
  toggleIgnoreProfile: (profileId: string) => Promise<LibraryEntry[]>;
  onGameLaunched: (callback: (payload: GameLaunchedPayload) => void) => () => void;
  openGameView: (profileId: string, handsFree: boolean, autoScrollSpeed: number) => Promise<GameViewLaunch>;
  updateGameViewBounds: (bounds: GameViewBounds) => Promise<void>;
  updateGameSession: (update: GameSessionUpdate) => Promise<void>;
  closeGameView: () => Promise<void>;
  onGameSignal: (callback: (signal: GameGuestSignal) => void) => () => void;
}

declare global {
  interface Window {
    ngdAPI?: NgdAPI;
  }
}

export {};
