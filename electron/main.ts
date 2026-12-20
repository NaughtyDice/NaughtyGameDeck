import { app, BrowserWindow, ipcMain, nativeImage, net, protocol, session, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  closeGameView,
  openGameView,
  registerWebviewHost,
  updateGameSession,
  updateGameViewBounds,
} from './game-view';
import { startDesktopSession, stopDesktopSession } from './desktop-session';
import { syncOfficialProfiles } from './approved-sync';
import {
  addLocalGame,
  approveStarterProfile,
  approvedProfilesDir,
  buildLibrary,
  bundledProfilesDir,
  clearGameCover,
  deleteCustomProfile,
  importCustomProfile,
  removeStarterProfile,
  launchGame,
  locateLocalHtml,
  openOfficialUrl,
  readAllProfiles,
  setGameCoverImage,
  setHandsFree,
  setOfficialPage,
  setStarterOfficialUrl,
  toggleFavorite,
  toggleIgnore,
  unlinkLocalHtml,
} from './library';
import { GAME_REQUEST_FORM_URL, OFFICIAL_MANIFEST_URL } from '../src/config/github';
import { isAllowedBannerImage } from '../src/core/ProfileValidator';
import {
  DEFAULT_NGD_CONFIG,
  sanitizeNgdConfig,
  sanitizeSafetyLimits,
  type ApprovedSyncResult,
  type NgdConfig,
  type SafetyLimits,
} from '../src/types/ngd';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE_NAME = 'ngd-config.json';

let mainWindow: BrowserWindow | null = null;
let activeGameProfileId: string | null = null;
let approvedSyncInflight: Promise<ApprovedSyncResult> | null = null;
let approvedSyncWaiters = 0;
let unseenApprovedAdded = 0;
let unseenApprovedIds: string[] = [];

app.setName('NaughtyGameDeck');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.naughtydice.naughtygamedeck');
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ngd-cover',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
  {
    scheme: 'ngd-banner',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

function getConfigPath(): string {
  return path.join(app.getPath('userData'), CONFIG_FILE_NAME);
}

async function readConfig(): Promise<NgdConfig> {
  try {
    const raw = await fs.readFile(getConfigPath(), 'utf8');
    return sanitizeNgdConfig(JSON.parse(raw) as unknown);
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code !== 'ENOENT') {
      console.error('Failed to read NGD config, restoring defaults.', error);
    }
    return structuredClone(DEFAULT_NGD_CONFIG);
  }
}

async function writeConfig(config: NgdConfig): Promise<NgdConfig> {
  const sanitized = sanitizeNgdConfig(config);
  const configPath = getConfigPath();
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  const tempPath = `${configPath}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify(sanitized, null, 2)}\n`, 'utf8');
  try {
    await fs.rename(tempPath, configPath);
  } catch {
    await fs.copyFile(tempPath, configPath);
    await fs.unlink(tempPath);
  }
  return sanitized;
}

function isMaintainerMode(): boolean {
  return process.env.NGD_MAINTAINER_MODE === 'true';
}

function isDevBuild(): boolean {
  return !app.isPackaged || isMaintainerMode();
}

function isNgdUiUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) {
    try {
      return parsed.origin === new URL(devServer).origin;
    } catch {
      return false;
    }
  }
  if (parsed.protocol !== 'file:') {
    return false;
  }
  const actual = path.normalize(fileURLToPath(parsed)).toLowerCase();
  const expected = path.normalize(path.join(__dirname, 'index.html')).toLowerCase();
  return actual === expected;
}

function isTrustedUi(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) {
    return false;
  }
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return false;
  }
  return isNgdUiUrl(frame.url);
}

function isTrustedSyncUi(event: IpcMainEvent): boolean {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) {
    return false;
  }
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return false;
  }
  return isNgdUiUrl(frame.url);
}

function handleUi(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isTrustedUi(event)) {
      throw new Error('Rejected IPC from an untrusted frame.');
    }
    return listener(event, ...args);
  });
}

function registerIpcHandlers(): void {
  ipcMain.on('ngd:is-dev-build', (event) => {
    event.returnValue = isTrustedSyncUi(event) && isDevBuild();
  });

  handleUi('ngd:get-config', async () => readConfig());

  handleUi('ngd:is-maintainer-mode', async () => isMaintainerMode());

  handleUi('ngd:is-dev-build', async () => isDevBuild());

  handleUi('ngd:save-config', async (_event, payload: unknown) => {
    const current = await readConfig();
    const incoming = sanitizeNgdConfig(payload);
    return writeConfig({
      safetyLimits: current.safetyLimits.calibrated
        ? incoming.safetyLimits.calibrated
          ? incoming.safetyLimits
          : current.safetyLimits
        : incoming.safetyLimits,
      hud: incoming.hud,
      links: current.links,
    });
  });

  handleUi('ngd:save-safety-limits', async (_event, payload: unknown) => {
    const current = await readConfig();
    const incoming = sanitizeSafetyLimits(payload);
    const limits: SafetyLimits = {
      ...incoming,
      calibrated: true,
    };
    return writeConfig({
      safetyLimits: limits,
      hud: {
        ...current.hud,
        bpm: Math.min(current.hud.bpm, limits.maxBpmCap),
        intensity: Math.min(current.hud.intensity, limits.maxIntensityCap),
      },
      links: current.links,
    });
  });

  handleUi('ngd:load-profiles', async () => buildLibrary(await readConfig()));

  handleUi('ngd:locate-local-html', async (event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'UNKNOWN_PROFILE' };
    }
    const current = await readConfig();
    const located = await locateLocalHtml(BrowserWindow.fromWebContents(event.sender), current, profileId);
    if (located.result.ok) {
      await writeConfig(located.config);
    }
    return located.result;
  });

  handleUi('ngd:unlink-local-html', async (_event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return buildLibrary(await readConfig());
    }
    const next = unlinkLocalHtml(await readConfig(), profileId);
    await writeConfig(next);
    return buildLibrary(next);
  });

  handleUi('ngd:set-hands-free', async (_event, profileId: unknown, enabled: unknown) => {
    if (typeof profileId !== 'string') {
      return buildLibrary(await readConfig());
    }
    const next = setHandsFree(await readConfig(), profileId, enabled === true);
    await writeConfig(next);
    return buildLibrary(next);
  });

  handleUi('ngd:open-official-url', async (_event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'NOT_IN_LIBRARY' };
    }
    return openOfficialUrl(await readConfig(), profileId);
  });

  handleUi('ngd:set-official-page', async (_event, profileId: unknown, url: unknown) => {
    if (typeof profileId !== 'string' || typeof url !== 'string') {
      return { ok: false, error: 'Paste an https URL, or leave it empty to clear the link.' };
    }
    const saved = await setOfficialPage(await readConfig(), profileId, url);
    if (saved.result.ok) {
      await writeConfig(saved.config);
    }
    return saved.result;
  });

  handleUi('ngd:delete-custom-profile', async (_event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'Only a custom imported profile can be removed.' };
    }
    const removed = await deleteCustomProfile(await readConfig(), profileId);
    if (removed.result.ok) {
      await writeConfig(removed.config);
    }
    return removed.result;
  });

  handleUi('ngd:set-starter-url', async (_event, profileId: unknown, url: unknown) => {
    if (!isDevBuild()) {
      return { ok: false, error: 'Profile URLs can be set only in maintainer mode.' };
    }
    if (typeof profileId !== 'string' || typeof url !== 'string') {
      return { ok: false, error: 'Paste an https URL, or leave it empty to clear the link.' };
    }
    const saved = await setStarterOfficialUrl(await readConfig(), profileId, url);
    return saved.result;
  });

  handleUi('ngd:approve-starter-profile', async (_event, profileId: unknown) => {
    if (!isDevBuild()) {
      return { ok: false, error: 'Profiles can be published only in maintainer mode.' };
    }
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'That starter profile is not on disk.' };
    }
    const published = await approveStarterProfile(await readConfig(), profileId);
    return published.result;
  });

  handleUi('ngd:remove-starter-profile', async (_event, profileId: unknown) => {
    if (!isDevBuild()) {
      return { ok: false, error: 'Profiles can be removed only in maintainer mode.' };
    }
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'That profile is not in the library.' };
    }
    const removed = await removeStarterProfile(await readConfig(), profileId);
    if (removed.result.ok) {
      await writeConfig(removed.config);
    }
    return removed.result;
  });

  handleUi('ngd:launch-game', async (event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'UNKNOWN_PROFILE', profileId: '' };
    }
    const launched = await launchGame(await readConfig(), profileId);
    if (!launched.result.ok || !launched.launched) {
      return launched.result;
    }
    await writeConfig(launched.config);
    if (launched.launched.launchType === 'executable') {
      const win = BrowserWindow.fromWebContents(event.sender);
      const started = win ? startDesktopSession(win, launched.launched.localHtmlPath) : { ok: false as const, error: 'Could not start that desktop game.' };
      if (!started.ok) {
        return { ok: false, error: 'LAUNCH_FAILED', profileId };
      }
    }
    activeGameProfileId = profileId;
    event.sender.send('ngd:game-launched', launched.launched);
    return launched.result;
  });

  handleUi('ngd:stop-desktop-session', async () => {
    stopDesktopSession();
    activeGameProfileId = null;
  });

  handleUi('ngd:sync-approved-profiles', async () => {
    approvedSyncWaiters += 1;
    try {
      const result = await runApprovedSync();
      unseenApprovedAdded = 0;
      unseenApprovedIds = [];
      return result;
    } finally {
      approvedSyncWaiters -= 1;
    }
  });

  handleUi('ngd:take-approved-notice', async () => {
    const notice = { added: unseenApprovedAdded, addedIds: unseenApprovedIds };
    unseenApprovedAdded = 0;
    unseenApprovedIds = [];
    return notice;
  });

  handleUi('ngd:import-profile', async (event) => {
    if (!isMaintainerMode()) {
      return { ok: false, error: 'JSON profile import is available only in maintainer mode.' };
    }
    const current = await readConfig();
    const imported = await importCustomProfile(BrowserWindow.fromWebContents(event.sender), current);
    return imported.result;
  });

  handleUi('ngd:open-game-request', async () => {
    let parsed: URL;
    try {
      parsed = new URL(GAME_REQUEST_FORM_URL);
    } catch {
      return { ok: false, error: 'INVALID_URL' };
    }
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return { ok: false, error: 'INVALID_URL' };
    }
    await shell.openExternal(parsed.href);
    return { ok: true };
  });

  handleUi('ngd:add-local-game', async (event) => {
    const current = await readConfig();
    const imported = await addLocalGame(BrowserWindow.fromWebContents(event.sender), current);
    if (imported.result.ok) {
      await writeConfig(imported.config);
    }
    return imported.result;
  });

  handleUi('ngd:set-game-cover', async (event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'That profile is not in the library.' };
    }
    const saved = await setGameCoverImage(BrowserWindow.fromWebContents(event.sender), await readConfig(), profileId);
    if (saved.result.ok) {
      await writeConfig(saved.config);
    }
    return saved.result;
  });

  handleUi('ngd:clear-game-cover', async (_event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return { ok: false, error: 'That profile is not in the library.' };
    }
    const current = await readConfig();
    if (!current.links.some((link) => link.profileId === profileId)) {
      return { ok: false, error: 'That profile does not have a cover yet.' };
    }
    const next = await clearGameCover(current, profileId);
    await writeConfig(next);
    return { ok: true, entries: await buildLibrary(next) };
  });

  handleUi('ngd:toggle-ignore', async (_event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return buildLibrary(await readConfig());
    }
    const next = await toggleIgnore(await readConfig(), profileId);
    if (!next) {
      return buildLibrary(await readConfig());
    }
    await writeConfig(next);
    return buildLibrary(next);
  });

  handleUi('ngd:toggle-favorite', async (_event, profileId: unknown) => {
    if (typeof profileId !== 'string') {
      return buildLibrary(await readConfig());
    }
    const next = await toggleFavorite(await readConfig(), profileId);
    if (!next) {
      return buildLibrary(await readConfig());
    }
    await writeConfig(next);
    return buildLibrary(next);
  });

  handleUi('ngd:open-game-view', async (event, profileId: unknown, handsFree: unknown, autoScrollSpeed: unknown) => {
    if (typeof profileId !== 'string') {
      throw new Error('Unknown profile.');
    }
    const speed = typeof autoScrollSpeed === 'number' ? autoScrollSpeed : 0;
    return openGameView(event.sender, await readConfig(), profileId, handsFree === true, speed);
  });

  handleUi('ngd:update-game-bounds', async (_event, bounds: unknown) => {
    if (!isBounds(bounds)) {
      return;
    }
    updateGameViewBounds(bounds);
  });

  handleUi('ngd:update-game-session', async (_event, update: unknown) => {
    if (!update || typeof update !== 'object') {
      return;
    }
    const record = update as { handsFree?: unknown; autoScrollSpeed?: unknown };
    const speed = typeof record.autoScrollSpeed === 'number' ? record.autoScrollSpeed : 0;
    await updateGameSession({
      handsFree: record.handsFree === true,
      autoScrollSpeed: speed,
    });
  });

  handleUi('ngd:close-game-view', async () => {
    await closeGameView();
    activeGameProfileId = null;
  });
}

async function currentLibrary(): Promise<ApprovedSyncResult['entries']> {
  return buildLibrary(await readConfig());
}

async function performApprovedSync(): Promise<ApprovedSyncResult> {
  try {
    const knownIds = new Set((await readAllProfiles()).map((profile) => profile.id));
    const result = await syncOfficialProfiles({
      manifestUrl: OFFICIAL_MANIFEST_URL,
      gameIsActive: () => activeGameProfileId !== null,
      destinationDir: approvedProfilesDir(),
      knownIds,
    });
    return classifyApprovedSync(result, await currentLibrary());
  } catch (error) {
    console.error('Approved profile sync failed.', error);
    return classifyApprovedSync(
      {
        ok: false,
        added: 0,
        addedIds: [],
        skipped: false,
        error: 'Could not reach the approved profile list.',
      },
      await currentLibrary(),
    );
  }
}

function isPlaceholderManifest(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'raw.githubusercontent.com' && parsed.pathname.includes('/OWNER/');
  } catch {
    return true;
  }
}

function classifyApprovedSync(
  result: Pick<ApprovedSyncResult, 'ok' | 'added' | 'addedIds' | 'skipped' | 'error'>,
  entries: ApprovedSyncResult['entries'],
): ApprovedSyncResult {
  const quietLocal = !result.ok && !result.skipped && (Boolean(process.env.VITE_DEV_SERVER_URL) || isPlaceholderManifest(OFFICIAL_MANIFEST_URL));
  if (quietLocal) {
    return {
      ok: true,
      added: 0,
      addedIds: [],
      localCatalog: true,
      skipped: false,
      error: '',
      entries,
    };
  }
  return { ...result, localCatalog: false, entries };
}

async function runApprovedSync(): Promise<ApprovedSyncResult> {
  if (activeGameProfileId !== null) {
    return {
      ok: false,
      added: 0,
      addedIds: [],
      localCatalog: false,
      skipped: true,
      error: 'A game is open. Profile sync waits until you return to the library.',
      entries: await currentLibrary(),
    };
  }
  if (!approvedSyncInflight) {
    approvedSyncInflight = performApprovedSync().finally(() => {
      approvedSyncInflight = null;
    });
  }
  return approvedSyncInflight;
}

async function kickoffApprovedSync(): Promise<void> {
  const result = await runApprovedSync();
  if (approvedSyncWaiters === 0 && result.added > 0) {
    unseenApprovedAdded = result.added;
    unseenApprovedIds = result.addedIds;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('ngd:approved-sync');
      }
    }
  }
  if (!result.ok && !result.skipped) {
    console.error('Approved profile sync:', result.error);
  }
}

function isBounds(value: unknown): value is { x: number; y: number; width: number; height: number } {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
  return [record.x, record.y, record.width, record.height].every((part) => typeof part === 'number' && Number.isFinite(part));
}

function applyProductionCsp(): void {
  if (process.env.VITE_DEV_SERVER_URL) {
    return;
  }

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ngd-cover: ngd-banner: https://raw.githubusercontent.com; font-src 'self'; connect-src 'self' ws://127.0.0.1:12345 https://raw.githubusercontent.com;",
        ],
      },
    });
  });
}

function resolveWindowIconPath(): string {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const bundled = path.join(app.getAppPath(), 'build', iconFile);
  if (existsSync(bundled)) {
    return bundled;
  }
  return path.join(process.resourcesPath, iconFile);
}

function createMainWindow(): BrowserWindow {
  const iconPath = resolveWindowIconPath();
  const icon = nativeImage.createFromPath(iconPath);
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0D0F14',
    title: 'NaughtyGameDeck',
    autoHideMenuBar: true,
    show: false,
    icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const windowIcon = nativeImage.createFromPath(iconPath);
  if (!windowIcon.isEmpty()) {
    win.setIcon(windowIcon);
  }
  registerWebviewHost(win);

  win.once('ready-to-show', () => {
    win.show();
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(__dirname, 'index.html'));
  }

  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });
  return win;
}

registerIpcHandlers();

app.whenReady().then(() => {
  protocol.handle('ngd-banner', async (request) => {
    const filePath = resolveBundledBanner(request.url);
    if (!filePath) {
      return new Response('missing', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).href);
  });
  protocol.handle('ngd-cover', async (request) => {
    const profileId = new URL(request.url).searchParams.get('id') ?? '';
    const link = (await readConfig()).links.find((item) => item.profileId === profileId);
    const savedCoverPath = link?.customCoverPath;
    if (!savedCoverPath || !isCoverFile(savedCoverPath)) {
      return new Response('missing', { status: 404 });
    }
    const fetched = await net.fetch(pathToFileURL(savedCoverPath).href);
    const headers = new Headers(fetched.headers);
    headers.set('cache-control', 'no-cache');
    return new Response(fetched.body, { status: fetched.status, headers });
  });
  applyProductionCsp();
  createMainWindow();
  void kickoffApprovedSync();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  stopDesktopSession();
  activeGameProfileId = null;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function resolveBundledBanner(requestUrl: string): string | null {
  let relative = '';
  try {
    relative = decodeURIComponent(new URL(requestUrl).pathname).replace(/^\//, '').replaceAll('\\', '/');
  } catch {
    return null;
  }
  if (!isAllowedBannerImage(relative) || !relative.startsWith('profiles/banners/')) {
    return null;
  }
  const bannersDir = path.resolve(bundledProfilesDir(), 'banners');
  const resolved = path.resolve(bannersDir, path.basename(relative));
  if (!resolved.startsWith(`${bannersDir}${path.sep}`) || !existsSync(resolved)) {
    return null;
  }
  return resolved;
}

function isCoverFile(filePath: string): boolean {
  const extension = path.extname(filePath).toLowerCase();
  return (extension === '.png' || extension === '.jpg' || extension === '.jpeg' || extension === '.webp') && existsSync(filePath);
}
