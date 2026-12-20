import { BrowserWindow, shell, type WebContents, type WebPreferences } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildLibrary } from './library';
import {
  sanitizeGameProfile,
  type GameProfile,
  type GameSessionUpdate,
  type GameViewBounds,
  type GameViewLaunch,
  type NgdConfig,
} from '../src/types/ngd';

interface GuestSession {
  ticket: number;
  profile: GameProfile;
  htmlPath: string;
  gameDir: string;
  host: WebContents;
  handsFree: boolean;
  autoScrollSpeed: number;
}

interface AttachedGame extends GuestSession {
  webContents: WebContents;
}

let attached: AttachedGame | null = null;
let pending: GuestSession | null = null;
let ticket = 0;

function gamePreloadPath(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), 'game-preload.mjs');
}

export async function openGameView(
  host: WebContents,
  config: NgdConfig,
  profileId: string,
  handsFree: boolean,
  autoScrollSpeed: number,
): Promise<GameViewLaunch> {
  const entries = await buildLibrary(config);
  const entry = entries.find((item) => item.profile.id === profileId);
  const htmlPath = entry?.link?.localHtmlPath ?? '';
  if (!entry || !htmlPath) {
    throw new Error('That profile has no linked HTML file.');
  }
  const stat = await fs.stat(htmlPath);
  if (!stat.isFile()) {
    throw new Error('The linked HTML file is missing.');
  }
  const profile = sanitizeGameProfile(entry.profile);
  if (!profile) {
    throw new Error('The game profile could not be read.');
  }

  ticket += 1;
  pending = {
    ticket,
    profile,
    htmlPath,
    gameDir: path.dirname(htmlPath),
    host,
    handsFree,
    autoScrollSpeed: clampSpeed(autoScrollSpeed),
  };
  if (attached && !attached.webContents.isDestroyed()) {
    attached.webContents.close();
  }
  attached = null;
  return {
    fileUrl: pathToFileURL(htmlPath).href,
    preloadUrl: pathToFileURL(gamePreloadPath()).href,
  };
}

export async function updateGameSession(update: GameSessionUpdate): Promise<void> {
  const game = attached ?? pending;
  if (!game) {
    return;
  }
  game.handsFree = update.handsFree;
  game.autoScrollSpeed = clampSpeed(update.autoScrollSpeed);
  if (attached) {
    sendSession(attached);
  }
}

export function updateGameViewBounds(bounds: GameViewBounds): void {
  void bounds;
}

export async function closeGameView(): Promise<void> {
  const current = attached;
  attached = null;
  if (current && pending?.ticket === current.ticket) {
    pending = null;
  }
  if (current && !current.webContents.isDestroyed()) {
    current.webContents.close();
  }
}

export function registerWebviewHost(win: BrowserWindow): void {
  const preloadPath = gamePreloadPath();
  win.webContents.on('will-attach-webview', (event, webPreferences) => {
    if (!sameFile(readPreload(webPreferences), preloadPath)) {
      event.preventDefault();
      return;
    }
    webPreferences.preload = preloadPath;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInWorker = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = false;
  });
  win.webContents.on('did-attach-webview', (_event, guest) => {
    adoptGuest(guest);
  });
}

function adoptGuest(guest: WebContents): void {
  const session = pending;
  if (!session || session.host.isDestroyed()) {
    guest.close();
    return;
  }
  const game: AttachedGame = { ...session, webContents: guest };
  attached = game;
  guest.setBackgroundThrottling(false);
  guardNavigation(game);
  const publish = () => {
    if (attached?.webContents === guest) {
      sendSession(attached);
    }
  };
  guest.on('did-finish-load', publish);
  guest.once('destroyed', () => {
    if (attached?.webContents === guest) {
      attached = null;
    }
  });
  if (!guest.isLoading()) {
    publish();
  }
}

function sendSession(game: AttachedGame): void {
  if (game.webContents.isDestroyed()) {
    return;
  }
  game.webContents.send('ngd:session', {
    profile: game.profile,
    handsFree: game.handsFree,
    autoScrollSpeed: game.autoScrollSpeed,
  });
}

function guardNavigation(game: AttachedGame): void {
  const contents = game.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    openIfUserLink(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (isInsideGame(game, url)) {
      return;
    }
    event.preventDefault();
    openIfUserLink(url);
  });
  contents.on('will-redirect', (event, url) => {
    if (!isInsideGame(game, url)) {
      event.preventDefault();
    }
  });
}

function isInsideGame(game: GuestSession, url: string): boolean {
  let filePath = '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') {
      return false;
    }
    filePath = fileURLToPath(parsed);
  } catch {
    return false;
  }
  const resolved = path.resolve(filePath);
  const root = path.resolve(game.gameDir);
  return resolved === root || resolved.startsWith(root + path.sep);
}

function openIfUserLink(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (parsed.protocol === 'https:') {
        void shell.openExternal(parsed.toString());
      }
    }
  } catch {
    // Ignore malformed popup targets.
  }
}

function readPreload(preferences: WebPreferences): string {
  return typeof preferences.preload === 'string' ? preferences.preload : '';
}

function sameFile(left: string, right: string): boolean {
  try {
    const a = normalizeFile(left);
    const b = normalizeFile(right);
    return a === b;
  } catch {
    return false;
  }
}

function normalizeFile(value: string): string {
  const filePath = value.startsWith('file:') ? fileURLToPath(value) : value;
  return path.normalize(filePath).toLowerCase();
}

function clampSpeed(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(10, Math.max(0, Math.round(value)));
}
