import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { BrowserWindow, globalShortcut, type Rectangle } from 'electron';
import type { HudStage } from '../src/types/ngd';

const SHORTCUTS: ReadonlyArray<readonly [string, HudStage]> = [
  ['Alt+0', 0],
  ['Alt+1', 1],
  ['Alt+2', 2],
  ['Alt+3', 3],
];

interface SavedWindow {
  bounds: Rectangle;
  maximized: boolean;
  alwaysOnTop: boolean;
  minWidth: number;
  minHeight: number;
}

let child: ChildProcess | null = null;
let savedWindow: SavedWindow | null = null;
let shortcutsRegistered = false;

export function startDesktopSession(win: BrowserWindow, filePath: string): { ok: true } | { ok: false; error: string } {
  stopDesktopSession();
  let proc: ChildProcess;
  try {
    proc = spawnDesktop(filePath);
  } catch (error) {
    console.error('Could not start desktop game', error);
    return { ok: false, error: 'Could not start that desktop game.' };
  }
  proc.unref();
  child = proc;
  const watchExit = path.extname(filePath).toLowerCase() !== '.lnk';
  proc.once('error', () => {
    if (child !== proc) {
      return;
    }
    finishProcess(win);
  });
  if (watchExit) {
    proc.once('exit', () => {
      if (child !== proc) {
        return;
      }
      finishProcess(win);
    });
  }
  registerShortcuts(win);
  enterCompanionWindow(win);
  return { ok: true };
}

export function stopDesktopSession(): void {
  const proc = child;
  child = null;
  proc?.removeAllListeners('exit');
  proc?.removeAllListeners('error');
  clearShortcuts();
  restoreCompanionWindow();
}

function finishProcess(win: BrowserWindow): void {
  child = null;
  clearShortcuts();
  restoreCompanionWindow();
  if (!win.isDestroyed()) {
    win.webContents.send('ngd:desktop-exited');
  }
}

function spawnDesktop(filePath: string): ChildProcess {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.bat' || extension === '.cmd' || extension === '.sh') {
    return spawn(filePath, [], { detached: true, stdio: 'ignore', shell: true, windowsHide: true });
  }
  if (extension === '.lnk') {
    return spawn('cmd.exe', ['/c', 'start', '', filePath], { detached: true, stdio: 'ignore', windowsHide: true });
  }
  if (extension === '.app' && process.platform === 'darwin') {
    return spawn('open', ['-W', filePath], { detached: true, stdio: 'ignore' });
  }
  return spawn(filePath, [], { detached: true, stdio: 'ignore' });
}

function registerShortcuts(win: BrowserWindow): void {
  clearShortcuts();
  for (const [accelerator, stage] of SHORTCUTS) {
    const registered = globalShortcut.register(accelerator, () => {
      if (!win.isDestroyed()) {
        win.webContents.send('ngd:desktop-hotkey', stage);
      }
    });
    if (!registered) {
      console.error(`Could not register ${accelerator}`);
    }
  }
  shortcutsRegistered = true;
}

function clearShortcuts(): void {
  if (!shortcutsRegistered) {
    return;
  }
  for (const [accelerator] of SHORTCUTS) {
    globalShortcut.unregister(accelerator);
  }
  shortcutsRegistered = false;
}

function enterCompanionWindow(win: BrowserWindow): void {
  if (savedWindow || win.isDestroyed()) {
    return;
  }
  const minimum = win.getMinimumSize();
  const minWidth = minimum[0] ?? 960;
  const minHeight = minimum[1] ?? 640;
  savedWindow = {
    bounds: win.getBounds(),
    maximized: win.isMaximized(),
    alwaysOnTop: win.isAlwaysOnTop(),
    minWidth,
    minHeight,
  };
  win.setMinimumSize(960, 320);
  const apply = () => {
    if (win.isDestroyed()) {
      return;
    }
    const current = win.getBounds();
    win.setAlwaysOnTop(true, 'floating');
    win.setBounds({
      x: current.x,
      y: current.y,
      width: Math.max(960, Math.min(current.width, 1280)),
      height: 360,
    });
  };
  if (win.isMaximized()) {
    win.unmaximize();
  }
  setTimeout(apply, 120);
}

function restoreCompanionWindow(): void {
  const snapshot = savedWindow;
  savedWindow = null;
  if (!snapshot) {
    return;
  }
  const win = BrowserWindow.getAllWindows().find((item) => !item.isDestroyed());
  if (!win) {
    return;
  }
  win.setMinimumSize(snapshot.minWidth, snapshot.minHeight);
  win.setAlwaysOnTop(snapshot.alwaysOnTop);
  if (snapshot.maximized) {
    win.maximize();
  } else {
    win.setBounds(snapshot.bounds);
  }
}
