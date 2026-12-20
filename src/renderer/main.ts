import licenseText from '../../LICENSE-THIRD-PARTY.md?raw';
import packageJson from '../../package.json';
import {
  DEFAULT_HUD_STATE,
  approvedShelfToast,
  isTfindexCardUrl,
  type AppRoute,
  type HudState,
  type LibraryDensity,
  type LibraryEntry,
  type LibraryFilter,
  type LibrarySort,
  type NgdConfig,
  type SafetyLimits,
} from '../types/ngd';
import { SafetyEngine } from '../core/SafetyEngine';
import { ControlRouter } from '../hardware/ControlRouter';
import { getNgdApi } from './api';
import { CalibrationGate } from './components/CalibrationGate';
import { LibraryGrid } from './components/LibraryGrid';
import { GameViewport } from './components/GameViewport';
import { TopHudBar } from './components/TopHudBar';
import { bindPanicListener } from './utils/PanicListener';

const api = getNgdApi();
const SECTION_STORAGE_KEY = 'ngd-library-sections';

function readCollapsedSections(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(SECTION_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    const source = parsed as Record<string, unknown>;
    const next: Record<string, boolean> = {};
    for (const key of ['favorites', 'ready', 'discover']) {
      if (source[key] === true) {
        next[key] = true;
      }
      if (key === 'discover' && source[key] === false) {
        next[key] = false;
      }
    }
    return next;
  } catch {
    return {};
  }
}

function writeCollapsedSections(sections: Record<string, boolean>): void {
  localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(sections));
}

interface AppModel {
  config: NgdConfig;
  route: AppRoute;
  hudVisible: boolean;
  stopFlash: boolean;
  library: LibraryEntry[];
  libraryQuery: string;
  libraryFilter: LibraryFilter;
  librarySort: LibrarySort;
  libraryDensity: LibraryDensity;
  collapsedSections: Record<string, boolean>;
  libraryScroll: number;
  libraryNotice: string;
  catalogStatus: string;
  newProfileIds: string[];
  approvedToast: string;
  maintainerMode: boolean;
  isDevBuild: boolean;
  showPendingDrafts: boolean;
  activeTitle: string;
  restoreLibrarySearch: boolean;
  activeGame: { profileId: string; title: string; handsFree: boolean; desktop: boolean } | null;
  exitingGame: boolean;
}

const appRoot = document.querySelector<HTMLElement>('#app');
if (!appRoot) {
  throw new Error('NGD root element #app was not found.');
}
const root: HTMLElement = appRoot;

const model: AppModel = {
  config: {
    safetyLimits: {
      calibrated: false,
      maxIntensityCap: 65,
      maxBpmCap: 140,
      strokeMin: 15,
      strokeMax: 80,
    },
    hud: { ...DEFAULT_HUD_STATE },
    links: [],
  },
  route: 'library',
  hudVisible: false,
  stopFlash: false,
  library: [],
  libraryQuery: '',
  libraryFilter: 'all',
  librarySort: 'favorites-ready',
  libraryDensity: 'comfortable',
  collapsedSections: readCollapsedSections(),
  libraryScroll: 0,
  libraryNotice: '',
  catalogStatus: '',
  newProfileIds: [],
  approvedToast: '',
  maintainerMode: false,
  isDevBuild: false,
  showPendingDrafts: false,
  activeTitle: '',
  restoreLibrarySearch: false,
  activeGame: null,
  exitingGame: false,
};

let hudBar: TopHudBar | null = null;
let gameViewport: GameViewport | null = null;
let gate: CalibrationGate | null = null;
let stopFlashTimer = 0;
let desktopPulse = 0;

function startDesktopPulse(): void {
  stopDesktopPulse();
  safetyEngine.pingHeartbeat();
  desktopPulse = window.setInterval(() => {
    safetyEngine.pingHeartbeat();
  }, 500);
}

function stopDesktopPulse(): void {
  window.clearInterval(desktopPulse);
  desktopPulse = 0;
}

const bootLimits = {
  calibrated: false,
  maxIntensityCap: 65,
  maxBpmCap: 140,
  strokeMin: 15,
  strokeMax: 80,
};

let controlRouter: ControlRouter;

const safetyEngine = new SafetyEngine(bootLimits, {
  stopAllDevices() {
    void controlRouter.emergencyStopAll();
  },
});

controlRouter = new ControlRouter(safetyEngine, bootLimits);

function shellMarkup(): string {
  return `
    <div class="ngd-shell" data-shell>
      <main class="ngd-main">
        <section class="ngd-view" data-view="library" ${model.route === 'library' ? '' : 'hidden'}>
          <div data-library></div>
        </section>
        <section class="ngd-view" data-view="calibration" ${model.route === 'calibration' && model.config.safetyLimits.calibrated ? '' : 'hidden'}>
          <div data-limits></div>
        </section>
        <section class="ngd-view" data-view="about" ${model.route === 'about' ? '' : 'hidden'}>
          <div class="ngd-tabbar">
            <h1>Licenses &amp; Attribution</h1>
            <span class="ngd-tabbar__pill">v${packageJson.version}</span>
          </div>
          <article class="ngd-panel glass-panel">
            <h2>LICENSE-THIRD-PARTY</h2>
            <pre class="ngd-license"></pre>
          </article>
        </section>
      </main>
    </div>
    <div class="ngd-stop-flash" data-stop-flash hidden>
      <div class="ngd-stop-flash__banner">Emergency stop</div>
    </div>
  `;
}

function render(): void {
  const libraryNode = root.querySelector<HTMLElement>('.ngd-library');
  if (libraryNode && model.route === 'library' && model.activeGame === null) {
    model.libraryScroll = libraryNode.scrollTop;
  }
  hudBar?.destroy();
  hudBar = null;
  const keepGame =
    gameViewport !== null &&
    model.activeGame !== null &&
    gameViewport.profileId === model.activeGame.profileId;
  if (keepGame) {
    gameViewport?.detach();
  } else {
    gameViewport?.destroy();
    gameViewport = null;
  }
  const calibrated = model.config.safetyLimits.calibrated;
  root.innerHTML = shellMarkup();

  const licenseNode = root.querySelector('.ngd-license');
  if (licenseNode) {
    licenseNode.textContent = licenseText;
  }

  const libraryHost = root.querySelector<HTMLElement>('[data-library]');
  if (libraryHost) {
    const restoreSearch = model.restoreLibrarySearch;
    model.restoreLibrarySearch = false;
    const grid = new LibraryGrid(libraryHost, libraryOptions());
    grid.mount();
    if (restoreSearch) {
      grid.update(libraryOptions(), true);
    }
    grid.restoreScroll(model.libraryScroll);
  }

  const shell = root.querySelector<HTMLElement>('[data-shell]');
  if (shell) {
    shell.hidden = !calibrated;
    shell.classList.toggle('is-stopped', model.stopFlash);
    shell.classList.toggle('is-playing', model.activeGame !== null);
    hudBar = new TopHudBar(shell, hudOptions());
    hudBar.mount();
    controlRouter.mount(shell, model.hudVisible, model.config.hud.collapsed);
    mountGame(shell);
  } else {
    hudBar = null;
  }

  const flash = root.querySelector<HTMLElement>('[data-stop-flash]');
  if (flash) {
    flash.hidden = !model.stopFlash;
  }

  const firstLaunch = !calibrated;
  const limitsHost = root.querySelector<HTMLElement>('[data-limits]');
  const pageLimits = calibrated && model.route === 'calibration' && limitsHost !== null;
  gate = new CalibrationGate(pageLimits && limitsHost ? limitsHost : root, {
    limits: model.config.safetyLimits,
    firstLaunch,
    layout: pageLimits ? 'page' : 'modal',
    onConfirm: confirmLimits,
    onCancel: () => {
      model.route = 'library';
      render();
    },
  });
  if (firstLaunch || pageLimits) {
    gate.show();
  } else {
    gate.hide();
  }
}

function mountGame(shell: HTMLElement): void {
  const game = model.activeGame;
  if (!game || game.desktop) {
    gameViewport?.destroy();
    gameViewport = null;
    return;
  }
  if (gameViewport?.profileId === game.profileId && gameViewport) {
    gameViewport.reattach(shell);
    return;
  }
  gameViewport?.destroy();
  gameViewport = new GameViewport(api, handleGameSignal);
  void gameViewport.mount(shell, {
    profileId: game.profileId,
    handsFree: game.handsFree,
    autoScrollSpeed: model.config.hud.autoScrollSpeed,
  });
}

function hudOptions() {
  return {
    route: model.route,
    hudVisible: model.hudVisible,
    hud: model.config.hud,
    limits: model.config.safetyLimits,
    engine: safetyEngine,
    hardware: controlRouter,
    onNavigate: (route: AppRoute) => {
      model.route = route;
      render();
    },
    onToggleHudPreview: () => {
      model.hudVisible = !model.hudVisible;
      render();
    },
    onHudChange: (hud: HudState) => {
      const modeChanged = hud.mode !== model.config.hud.mode;
      model.config = {
        ...model.config,
        hud,
      };
      void persistHud();
      if (modeChanged) {
        void controlRouter.setMode(hud.mode);
      }
      if (model.activeGame) {
        void api.updateGameSession({
          handsFree: model.activeGame.handsFree,
          autoScrollSpeed: hud.autoScrollSpeed,
        });
      }
      render();
    },
    onEmergencyStop: () => {
      safetyEngine.triggerEmergencyStop();
    },
    gameActive: model.activeGame !== null,
    desktopCompanion: model.activeGame?.desktop === true,
    handsFree: model.activeGame?.handsFree === true,
    onExitGame: () => {
      void exitToLibrary();
    },
    onToggleHandsFree: () => {
      void toggleHandsFree();
    },
    onOpenSafetyLimits: () => {
      void pauseAndOpenSafetyLimits();
    },
  };
}

const PENDING_STORAGE_KEY = 'ngd-show-pending-drafts';

function readShowPendingDrafts(fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(PENDING_STORAGE_KEY);
    if (raw === 'true') {
      return true;
    }
    if (raw === 'false') {
      return false;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function writeShowPendingDrafts(show: boolean): void {
  localStorage.setItem(PENDING_STORAGE_KEY, show ? 'true' : 'false');
}

function libraryEntries(): LibraryEntry[] {
  if (!model.isDevBuild) {
    return model.library.filter((entry) => entry.profile.approvalStatus === 'approved' || entry.custom);
  }
  if (model.showPendingDrafts) {
    return model.library;
  }
  return model.library.filter((entry) => entry.profile.approvalStatus === 'approved' || entry.custom);
}

function libraryOptions() {
  return {
    entries: libraryEntries(),
    query: model.libraryQuery,
    filter: model.libraryFilter,
    sort: model.librarySort,
    density: model.libraryDensity,
    collapsedSections: model.collapsedSections,
    notice: model.libraryNotice,
    toast: model.approvedToast,
    catalogStatus: model.catalogStatus,
    newProfileIds: model.newProfileIds,
    maintainerMode: model.maintainerMode,
    isDevBuild: model.isDevBuild,
    showPendingDrafts: model.showPendingDrafts,
    pendingCount: model.library.filter((entry) => entry.profile.approvalStatus !== 'approved' && !entry.custom).length,
    activeTitle: model.activeTitle,
    onQuery: (query: string) => {
      model.libraryQuery = query;
      model.restoreLibrarySearch = true;
      render();
    },
    onFilter: (filter: LibraryFilter) => {
      model.libraryFilter = filter;
      render();
    },
    onSort: (sort: LibrarySort) => {
      model.librarySort = sort;
      render();
    },
    onDensity: (density: LibraryDensity) => {
      model.libraryDensity = density;
      render();
    },
    onToggleSection: (sectionId: string) => {
      const collapsed = sectionId === 'discover' ? model.collapsedSections.discover !== false : model.collapsedSections[sectionId] === true;
      model.collapsedSections = {
        ...model.collapsedSections,
        [sectionId]: !collapsed,
      };
      writeCollapsedSections(model.collapsedSections);
      render();
    },
    onLocate: (profileId: string) => {
      void locateProfile(profileId);
    },
    onUnlink: (profileId: string) => {
      void unlinkProfile(profileId);
    },
    onHandsFree: (profileId: string, enabled: boolean) => {
      void setHandsFree(profileId, enabled);
    },
    onOpenOfficial: (profileId: string) => {
      void openOfficial(profileId);
    },
    onSaveOfficial: (profileId: string, url: string) => {
      void saveOfficial(profileId, url);
    },
    onDeleteCustom: (profileId: string) => {
      void deleteCustom(profileId);
    },
    onSetStarterUrl: (profileId: string, url: string) => {
      void setStarterUrl(profileId, url);
    },
    onApproveStarter: (profileId: string) => {
      void approveStarter(profileId);
    },
    onRemoveStarter: (profileId: string) => {
      void removeStarter(profileId);
    },
    onLaunch: (profileId: string) => {
      void launchProfile(profileId);
    },
    onImport: () => {
      void importProfile();
    },
    onAddHtml: () => {
      void importHtmlGame();
    },
    onRequestGame: () => {
      void requestGame();
    },
    onCheckProfiles: () => {
      void checkApprovedProfiles();
    },
    onCover: (profileId: string) => {
      void chooseCover(profileId);
    },
    onClearCover: (profileId: string) => {
      void clearCover(profileId);
    },
    onFavorite: (profileId: string) => {
      void toggleFavorite(profileId);
    },
    onIgnore: (profileId: string) => {
      void toggleIgnored(profileId);
    },
    onTogglePending: () => {
      if (!model.isDevBuild) {
        return;
      }
      model.showPendingDrafts = !model.showPendingDrafts;
      writeShowPendingDrafts(model.showPendingDrafts);
      render();
    },
  };
}

async function refreshLibrary(): Promise<void> {
  model.library = await api.loadProfiles();
}

function rememberNewProfiles(ids: string[]): void {
  if (ids.length === 0) {
    return;
  }
  model.newProfileIds = [...new Set([...model.newProfileIds, ...ids])];
}

async function applyApprovedNotice(): Promise<void> {
  const notice = await api.takeApprovedNotice();
  if (notice.added <= 0) {
    return;
  }
  rememberNewProfiles(notice.addedIds);
  model.approvedToast = approvedShelfToast(notice.added);
  model.library = await api.loadProfiles();
  if (model.activeGame) {
    return;
  }
  render();
}

async function checkApprovedProfiles(): Promise<void> {
  if (model.activeGame) {
    model.libraryNotice = 'A game is open. Profile sync waits until you return to the library.';
    render();
    return;
  }
  model.libraryNotice = 'Checking for new approved profiles…';
  render();
  const result = await api.syncApprovedProfiles();
  model.library = result.entries;
  if (result.localCatalog) {
    model.libraryNotice = '';
    model.catalogStatus = 'Local Catalog Active';
    render();
    return;
  }
  if (result.skipped) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  if (!result.ok) {
    model.catalogStatus = '';
    model.libraryNotice = result.error || 'Could not reach the approved profile list.';
    render();
    return;
  }
  model.catalogStatus = '';
  if (result.added > 0) {
    rememberNewProfiles(result.addedIds);
    model.libraryNotice = '';
    model.approvedToast = approvedShelfToast(result.added);
  } else {
    model.libraryNotice = 'Approved profiles are up to date.';
  }
  render();
}

async function locateProfile(profileId: string): Promise<void> {
  const result = await api.locateLocalHtml(profileId);
  if (!result.ok) {
    if (result.error === 'FILE_NOT_FOUND') {
      model.libraryNotice = 'That file could not be read. Pick the HTML file again.';
    }
    render();
    return;
  }
  model.libraryNotice = 'Local HTML linked. Nothing was downloaded.';
  model.config = await api.getConfig();
  await refreshLibrary();
  render();
}

async function unlinkProfile(profileId: string): Promise<void> {
  model.library = await api.unlinkLocalHtml(profileId);
  model.config = await api.getConfig();
  model.libraryNotice = 'Local HTML path cleared.';
  render();
}

async function setHandsFree(profileId: string, enabled: boolean): Promise<void> {
  model.library = await api.setHandsFree(profileId, enabled);
  model.config = await api.getConfig();
  render();
}

async function openOfficial(profileId: string): Promise<void> {
  const entry = model.library.find((item) => item.profile.id === profileId);
  const result = await api.openOfficialUrl(profileId);
  const tfindex = entry ? isTfindexCardUrl(entry.officialUrl) : false;
  model.libraryNotice = result.ok
    ? tfindex
      ? 'Opened the TFindex card in your browser.'
      : 'Opened the official page in your browser.'
    : 'That page is missing or is not https.';
  render();
}

async function saveOfficial(profileId: string, url: string): Promise<void> {
  const result = await api.setOfficialPage(profileId, url);
  if (!result.ok) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  model.library = result.entries;
  model.config = await api.getConfig();
  model.libraryNotice = url.trim() === '' ? 'Official page cleared.' : 'Official page saved.';
  render();
}

async function setStarterUrl(profileId: string, url: string): Promise<void> {
  const result = await api.setStarterOfficialUrl(profileId, url);
  if (!result.ok) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  model.library = result.entries;
  model.libraryNotice = url.trim() === '' ? 'Official URL cleared.' : 'Official URL saved to the profile.';
  render();
}

async function approveStarter(profileId: string): Promise<void> {
  const result = await api.approveStarterProfile(profileId);
  if (!result.ok) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  model.library = result.entries;
  model.libraryNotice = 'Profile approved and published.';
  render();
}

async function removeStarter(profileId: string): Promise<void> {
  if (model.activeGame?.profileId === profileId) {
    await api.closeGameView();
    model.activeGame = null;
  }
  const result = await api.removeStarterProfile(profileId);
  if (!result.ok) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  model.library = result.entries;
  model.config = await api.getConfig();
  model.libraryNotice = 'Profile removed. The local game file was left on disk.';
  render();
}

async function deleteCustom(profileId: string): Promise<void> {
  if (model.activeGame?.profileId === profileId) {
    await api.closeGameView();
    model.activeGame = null;
  }
  const result = await api.deleteCustomProfile(profileId);
  if (!result.ok) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  model.library = result.entries;
  model.config = await api.getConfig();
  model.libraryNotice = 'Custom profile removed. The HTML file was left on disk.';
  render();
}

async function launchProfile(profileId: string): Promise<void> {
  const result = await api.launchGame(profileId);
  if (!result.ok) {
    model.libraryNotice =
      result.error === 'FILE_NOT_FOUND'
        ? 'Saved game file is missing. Locate it again before launch.'
        : result.error === 'LAUNCH_FAILED'
          ? 'Could not start that desktop game.'
          : 'Link a local game file before launch.';
    await refreshLibrary();
    render();
    return;
  }
  model.activeTitle = result.entry.profile.title;
  model.hudVisible = true;
  const desktop = result.entry.link?.launchType === 'executable';
  model.activeGame = {
    profileId: result.entry.profile.id,
    title: result.entry.profile.title,
    handsFree: desktop ? false : result.entry.link?.handsFreeDefault === true,
    desktop,
  };
  if (desktop) {
    startDesktopPulse();
  }
  model.config = {
    ...model.config,
    hud: {
      ...model.config.hud,
      collapsed: false,
    },
  };
  model.libraryNotice = desktop
    ? `Playing ${result.entry.profile.title} in companion HUD mode.`
    : `Playing ${result.entry.profile.title} from your local HTML file.`;
  model.library = model.library.map((entry) => (entry.profile.id === result.entry.profile.id ? result.entry : entry));
  render();
}

async function importProfile(): Promise<void> {
  const result = await api.importCustomProfile();
  if (!result.ok) {
    if (result.error !== 'Import cancelled.') {
      model.libraryNotice = result.error;
      render();
    }
    return;
  }
  model.library = result.entries;
  model.libraryNotice = 'Custom profile imported from your JSON file.';
  render();
}

async function requestGame(): Promise<void> {
  const result = await api.openGameRequestForm();
  model.libraryNotice = result.ok
    ? 'Opened the game request form in your browser.'
    : 'The game request form could not be opened.';
  render();
}

async function importHtmlGame(): Promise<void> {
  const result = await api.addLocalGame();
  if (!result.ok) {
    if (result.error !== 'Import cancelled.') {
      model.libraryNotice = result.error;
      render();
    }
    return;
  }
  model.library = result.entries;
  model.config = await api.getConfig();
  const added = result.entries.find((entry) => entry.profile.id === result.profileId);
  model.libraryNotice = added?.link?.launchType === 'executable'
    ? `${result.title} is ready. Launch opens the desktop game beside the companion HUD.`
    : `${result.title} is ready from your local HTML file.`;
  render();
}

async function chooseCover(profileId: string): Promise<void> {
  const result = await api.setGameCoverImage(profileId);
  if (!result.ok) {
    if (result.error !== 'Cover cancelled.') {
      model.libraryNotice = result.error;
      render();
    }
    return;
  }
  model.config = await api.getConfig();
  model.library = result.entries;
  model.libraryNotice = 'Local cover saved. NGD did not download artwork.';
  render();
}

async function clearCover(profileId: string): Promise<void> {
  const result = await api.clearGameCover(profileId);
  if (!result.ok) {
    model.libraryNotice = result.error;
    render();
    return;
  }
  model.config = await api.getConfig();
  model.library = result.entries;
  model.libraryNotice = 'Cover cleared. The procedural banner is back.';
  render();
}

async function toggleIgnored(profileId: string): Promise<void> {
  model.library = await api.toggleIgnoreProfile(profileId);
  model.config = await api.getConfig();
  render();
}

async function toggleFavorite(profileId: string): Promise<void> {
  model.library = await api.toggleFavorite(profileId);
  model.config = await api.getConfig();
  render();
}

async function closeActiveGame(): Promise<boolean> {
  if (!model.activeGame || model.exitingGame) {
    return false;
  }
  const desktop = model.activeGame.desktop;
  model.exitingGame = true;
  if (desktop) {
    stopDesktopPulse();
    await api.stopDesktopSession();
  }
  await safetyEngine.requestSafeExit();
  await controlRouter.emergencyStopAll();
  controlRouter.resumeAfterReset();
  if (!desktop) {
    await api.closeGameView();
  }
  model.activeGame = null;
  model.exitingGame = false;
  return true;
}

async function exitToLibrary(): Promise<void> {
  if (!(await closeActiveGame())) {
    return;
  }
  model.route = 'library';
  model.libraryNotice = 'Returned to the library.';
  render();
}

async function pauseAndOpenSafetyLimits(): Promise<void> {
  await closeActiveGame();
  model.route = 'calibration';
  render();
}

async function toggleHandsFree(): Promise<void> {
  const game = model.activeGame;
  if (!game) {
    return;
  }
  const handsFree = !game.handsFree;
  model.activeGame = { ...game, handsFree };
  model.library = await api.setHandsFree(game.profileId, handsFree);
  model.config = await api.getConfig();
  await api.updateGameSession({
    handsFree,
    autoScrollSpeed: model.config.hud.autoScrollSpeed,
  });
  render();
}

async function persistHud(): Promise<void> {
  model.config = await api.saveConfig(model.config);
}

async function confirmLimits(limits: SafetyLimits): Promise<void> {
  model.config = await api.saveSafetyLimits(limits);
  safetyEngine.setLimits(model.config.safetyLimits);
  controlRouter.setLimits(model.config.safetyLimits);
  model.route = 'library';
  await refreshLibrary();
  render();
}

function showEmergencyStop(): void {
  model.hudVisible = true;
  model.config = {
    ...model.config,
    hud: {
      ...model.config.hud,
      collapsed: false,
      stage: 0,
      bpm: 0,
      intensity: 0,
    },
  };
  model.stopFlash = true;
  window.clearTimeout(stopFlashTimer);
  stopFlashTimer = window.setTimeout(() => {
    model.stopFlash = false;
    const flash = root.querySelector<HTMLElement>('[data-stop-flash]');
    if (flash) {
      flash.hidden = true;
    }
    root.querySelector('[data-shell]')?.classList.remove('is-stopped');
  }, 1600);
  render();
}

function handleGameSignal(signal: { type: 'heartbeat' } | { type: 'stage'; stage: 0 | 1 | 2 | 3 } | { type: 'panic' }): void {
  if (!model.activeGame || model.exitingGame || model.activeGame.desktop) {
    return;
  }
  if (signal.type === 'heartbeat') {
    safetyEngine.pingHeartbeat();
    return;
  }
  if (signal.type === 'panic') {
    safetyEngine.triggerEmergencyStop();
    return;
  }
  safetyEngine.setStage(signal.stage, {
    source: 'passage',
    loopLatch: signal.stage === 2,
  });
}

async function bootstrap(): Promise<void> {
  model.config = await api.getConfig();
  model.maintainerMode = await api.isMaintainerMode();
  model.isDevBuild = api.isDevBuild === true;
  model.showPendingDrafts = model.isDevBuild && readShowPendingDrafts(model.maintainerMode);
  safetyEngine.setLimits(model.config.safetyLimits);
  controlRouter.setLimits(model.config.safetyLimits);
  safetyEngine.start();
  void controlRouter.setMode(model.config.hud.mode);
  safetyEngine.addEventListener('engine:emergency-stop', () => {
    showEmergencyStop();
  });
  bindPanicListener(safetyEngine);
  if (model.config.safetyLimits.calibrated) {
    await refreshLibrary();
  }
  api.onGameLaunched((payload) => {
    model.activeTitle = payload.title;
    model.hudVisible = true;
    const desktop = payload.launchType === 'executable';
    model.activeGame = {
      profileId: payload.profileId,
      title: payload.title,
      handsFree: desktop ? false : payload.handsFreeDefault,
      desktop,
    };
    if (desktop) {
      startDesktopPulse();
    }
    model.config = {
      ...model.config,
      hud: {
        ...model.config.hud,
        collapsed: false,
      },
    };
    model.libraryNotice = desktop
      ? `Playing ${payload.title} in companion HUD mode.`
      : `Playing ${payload.title} from your local HTML file.`;
    render();
  });
  api.onDesktopHotkey((stage) => {
    if (!model.activeGame?.desktop || model.exitingGame) {
      return;
    }
    if (stage === 0) {
      safetyEngine.setStage(0, { source: 'explicit' });
      return;
    }
    safetyEngine.setStage(stage, {
      source: 'explicit',
      arousal: stage === 1 ? 18 : stage === 2 ? 57 : 90,
      loopLatch: stage === 2,
    });
  });

  api.onDesktopExited(() => {
    if (model.activeGame?.desktop) {
      void exitToLibrary();
    }
  });

  api.onApprovedSync(() => {
    void applyApprovedNotice();
  });
  await applyApprovedNotice();
  render();
}

void bootstrap();
