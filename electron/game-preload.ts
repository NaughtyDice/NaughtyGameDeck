import { ipcRenderer } from 'electron';
import type { GameDomConfig, HudStage, StageRule } from '../src/types/ngd';
import handsFreeCss from '../src/renderer/styles/hands-free.css';

interface GuestSession {
  profile: {
    domConfig: GameDomConfig;
    stageRules: StageRule[];
  };
  handsFree: boolean;
  autoScrollSpeed: number;
}

const HEARTBEAT_MS = 500;
const SCROLL_RESUME_MS = 1500;
const SPACE_HOLD_MS = 600;
const SCAN_DEBOUNCE_MS = 250;

let session: GuestSession | null = null;
let observer: MutationObserver | null = null;
let heartbeatTimer = 0;
let scrollTimer = 0;
let scrollPaused = false;
let resumeTimer = 0;
let lastScrollAt = 0;
let spaceTimer = 0;
let spaceFired = false;
let lastStageKey = '';
let scanTimer = 0;

ipcRenderer.on('ngd:session', (_event, payload: unknown) => {
  const next = readSession(payload);
  if (!next) {
    return;
  }
  session = next;
  ensureStyle();
  ensureHeartbeat();
  ensureScroll();
  whenDomReady(() => {
    ensureObserver();
    scheduleScan();
  });
});

function readSession(payload: unknown): GuestSession | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as {
    profile?: { domConfig?: GameDomConfig; stageRules?: StageRule[] };
    handsFree?: unknown;
    autoScrollSpeed?: unknown;
  };
  const domConfig = record.profile?.domConfig;
  const stageRules = record.profile?.stageRules;
  if (!domConfig || !Array.isArray(stageRules)) {
    return null;
  }
  const speed = typeof record.autoScrollSpeed === 'number' ? record.autoScrollSpeed : 0;
  return {
    profile: { domConfig, stageRules },
    handsFree: record.handsFree === true,
    autoScrollSpeed: Math.min(10, Math.max(0, Math.round(speed))),
  };
}

function ensureStyle(): void {
  if (document.getElementById('ngd-hands-free-style')) {
    return;
  }
  const style = document.createElement('style');
  style.id = 'ngd-hands-free-style';
  style.textContent = handsFreeCss;
  document.documentElement.append(style);
}

function whenDomReady(run: () => void): void {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', run, { once: true });
    return;
  }
  run();
}

function scheduleScan(): void {
  window.clearTimeout(scanTimer);
  scanTimer = window.setTimeout(() => {
    scanTimer = 0;
    pinMedia();
    publishStage();
    refreshHandsFree();
  }, SCAN_DEBOUNCE_MS);
}

function ensureObserver(): void {
  if (observer || !document.body) {
    return;
  }
  observer = new MutationObserver(() => {
    scheduleScan();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
}

function ensureHeartbeat(): void {
  if (heartbeatTimer !== 0) {
    return;
  }
  heartbeatTimer = window.setInterval(() => {
    if (document.body && document.readyState !== 'loading') {
      ipcRenderer.sendToHost('ngd:heartbeat');
    }
  }, HEARTBEAT_MS);
}

function publishStage(): void {
  if (!session) {
    return;
  }
  const reading = readPassage(session);
  const key = `${reading.stage}:${Math.round(reading.arousal)}:${reading.loopLatch}`;
  if (key === lastStageKey) {
    return;
  }
  lastStageKey = key;
  ipcRenderer.sendToHost('ngd:stage', reading.stage);
}

function readPassage(active: GuestSession): { stage: HudStage; arousal: number; loopLatch: boolean } {
  const { domConfig, stageRules } = active.profile;
  const passage = activePassage();
  const loopLatch = passage ? hasVisibleMatchWithin(passage, domConfig.loopLatchSelector) : false;
  let best: { rule: StageRule; score: number; ratio: number } | null = null;
  if (passage) {
    const tags = tokens(passage.getAttribute('data-tags') ?? '');
    const classes = [...passage.classList].map((name) => name.toLowerCase());
    const text = (passage.textContent ?? '').toLowerCase();
    for (const rule of stageRules) {
      let score = 0;
      for (const tag of rule.passageTags) {
        const needle = tag.toLowerCase();
        if (tags.includes(needle) || classes.includes(needle)) {
          score += 3;
        }
      }
      let hits = 0;
      for (const word of rule.bodyKeywords) {
        if (word && text.includes(word.toLowerCase())) {
          hits += 1;
          score += 1;
        }
      }
      const ratio = rule.bodyKeywords.length === 0 ? 0.5 : hits / rule.bodyKeywords.length;
      if (score > 0 && (!best || score > best.score || (score === best.score && rule.stage > best.rule.stage))) {
        best = { rule, score, ratio };
      }
    }
  }
  let stage: HudStage = best ? best.rule.stage : 0;
  let arousal = best ? best.rule.minArousal + (best.rule.maxArousal - best.rule.minArousal) * best.ratio : 0;
  if (loopLatch && stage < 2) {
    stage = 2;
    const loopRule = stageRules.find((rule) => rule.stage === 2);
    arousal = loopRule ? (loopRule.minArousal + loopRule.maxArousal) / 2 : 50;
  }
  return {
    stage,
    arousal: Math.min(100, Math.max(0, arousal)),
    loopLatch,
  };
}

function refreshHandsFree(): void {
  const choices = visibleChoices();
  document.querySelectorAll('[data-ngd-keycap]').forEach((node) => {
    node.remove();
  });
  if (!session?.handsFree || choices.length < 2 || choices.length > 9) {
    return;
  }
  choices.forEach((choice, index) => {
    const badge = document.createElement('span');
    badge.className = 'ngd-keycap';
    badge.dataset.ngdKeycap = String(index + 1);
    badge.textContent = String(index + 1);
    choice.prepend(badge);
  });
}

function visibleChoices(): HTMLElement[] {
  if (!session) {
    return [];
  }
  return [...document.querySelectorAll(session.profile.domConfig.choiceSelector)].filter(
    (node): node is HTMLElement => node instanceof HTMLElement && isVisible(node),
  );
}

function ensureScroll(): void {
  if (scrollTimer !== 0) {
    return;
  }
  lastScrollAt = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(64, now - lastScrollAt);
    lastScrollAt = now;
    const speed = session?.autoScrollSpeed ?? 0;
    if (speed > 0 && !scrollPaused) {
      const target = scrollTarget();
      if (target) {
        target.scrollTop += (speed * 22 * dt) / 1000;
      }
    }
    scrollTimer = window.requestAnimationFrame(tick);
  };
  scrollTimer = window.requestAnimationFrame(tick);
}

function scrollTarget(): HTMLElement | null {
  const passage = session ? queryFirst(session.profile.domConfig.passageSelector) : null;
  if (passage && passage.scrollHeight > passage.clientHeight + 8) {
    return passage;
  }
  const root = document.scrollingElement;
  return root instanceof HTMLElement ? root : document.documentElement;
}

function pinMedia(): void {
  if (!document.body || !session) {
    return;
  }
  const passage = activePassage();
  const dock = document.getElementById('ngd-pinned-media-dock');
  if (!passage) {
    clearMediaDock(dock);
    return;
  }
  const owned = passageOwnedMedia(passage);
  const ownedSrcs = mediaSrcList(owned);
  const shownSrcs = dock && passage.contains(dock) ? mediaSrcList([...dock.querySelectorAll('video, img')]) : [];
  if (ownedSrcs.length === 0 || !sameSrcList(ownedSrcs, shownSrcs)) {
    clearMediaDock(dock);
    if (ownedSrcs.length === 0) {
      return;
    }
    const fresh = passageOwnedMedia(passage).filter((node) => isPinnedMedia(node));
    const next = ensureMediaDock();
    placeDock(passage, next);
    for (const node of fresh) {
      next.append(dockClip(node));
    }
    const empty = next.childElementCount === 0;
    next.hidden = empty;
    next.style.display = empty ? 'none' : 'flex';
    return;
  }
  if (dock) {
    placeDock(passage, dock);
    dock.hidden = false;
    dock.style.display = 'flex';
  }
}

function activePassage(): HTMLElement | null {
  if (!session) {
    return null;
  }
  let nodes: Element[] = [];
  try {
    nodes = [...document.querySelectorAll(session.profile.domConfig.passageSelector)];
  } catch {
    return null;
  }
  const visible = nodes.find((node): node is HTMLElement => node instanceof HTMLElement && isVisible(node));
  return visible ?? queryFirst(session.profile.domConfig.passageSelector);
}

function ensureMediaDock(): HTMLElement {
  const existing = document.getElementById('ngd-pinned-media-dock');
  if (existing) {
    return existing;
  }
  const dock = document.createElement('div');
  dock.id = 'ngd-pinned-media-dock';
  dock.hidden = true;
  dock.style.display = 'none';
  return dock;
}

function placeDock(passage: HTMLElement, dock: HTMLElement): void {
  const anchor = [...passage.childNodes].find((node) => node !== dock) ?? null;
  if (dock.parentElement !== passage || dock.nextSibling !== anchor) {
    passage.insertBefore(dock, anchor);
  }
}

function clearMediaDock(dock: HTMLElement | null): void {
  if (dock) {
    dock.innerHTML = '';
    dock.hidden = true;
    dock.style.display = 'none';
  }
  document.querySelectorAll('[data-ngd-docked="true"]').forEach((node) => {
    if (node instanceof HTMLVideoElement) {
      node.pause();
    }
    node.removeAttribute('data-ngd-docked');
  });
}

function passageOwnedMedia(passage: HTMLElement): HTMLElement[] {
  if (!session) {
    return [];
  }
  const dock = document.getElementById('ngd-pinned-media-dock');
  let nodes: Element[] = [];
  try {
    nodes = [...passage.querySelectorAll(session.profile.domConfig.mediaSelector)];
  } catch {
    return [];
  }
  return nodes.filter((node): node is HTMLElement => {
    if (!(node instanceof HTMLElement) || (dock && dock.contains(node))) {
      return false;
    }
    return node.dataset.ngdDocked === 'true' || isPinnedMedia(node);
  });
}

function dockClip(node: HTMLElement): HTMLElement {
  const copy = node.cloneNode(true);
  if (!(copy instanceof HTMLElement)) {
    return node;
  }
  copy.removeAttribute('data-ngd-docked');
  node.dataset.ngdDocked = 'true';
  if (node instanceof HTMLVideoElement) {
    node.pause();
  }
  if (copy instanceof HTMLVideoElement) {
    copy.autoplay = true;
    void copy.play().catch(() => undefined);
  }
  return copy;
}

function mediaSrcList(nodes: Element[]): string[] {
  return nodes
    .map((node) => (node instanceof HTMLElement ? mediaSrc(node) : ''))
    .filter((src) => src.length > 0);
}

function mediaSrc(node: HTMLElement): string {
  const source = node.querySelector('source');
  const attr = node.getAttribute('src') || source?.getAttribute('src') || '';
  const prop = node instanceof HTMLVideoElement || node instanceof HTMLImageElement ? node.src : '';
  const raw = (attr || prop).trim();
  if (!raw) {
    return '';
  }
  try {
    return new URL(raw, document.baseURI).href;
  } catch {
    return raw;
  }
}

function sameSrcList(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((src, index) => src === right[index]);
}

function isPinnedMedia(node: HTMLElement): boolean {
  const style = getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  if (node instanceof HTMLVideoElement) {
    return true;
  }
  if (node instanceof HTMLImageElement) {
    const src = (node.currentSrc || node.getAttribute('src') || '').toLowerCase();
    return src.includes('.gif');
  }
  return false;
}

function pauseScroll(): void {
  scrollPaused = true;
  window.clearTimeout(resumeTimer);
  resumeTimer = window.setTimeout(() => {
    scrollPaused = false;
  }, SCROLL_RESUME_MS);
}

window.addEventListener('mousemove', pauseScroll, true);
window.addEventListener(
  'mouseover',
  (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('a, button, input, textarea, select, video')) {
      pauseScroll();
    }
  },
  true,
);

window.addEventListener('keydown', (event) => {
  if (isTypingTarget(event.target)) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    ipcRenderer.sendToHost('ngd:panic');
    return;
  }
  if (isSpace(event) && !event.repeat && spaceTimer === 0) {
    spaceFired = false;
    spaceTimer = window.setTimeout(() => {
      spaceTimer = 0;
      spaceFired = true;
      ipcRenderer.sendToHost('ngd:panic');
    }, SPACE_HOLD_MS);
    return;
  }
  if (!session?.handsFree || event.repeat) {
    return;
  }
  const index = Number(event.key);
  const choices = visibleChoices();
  const choice = index >= 1 && index <= 9 ? choices[index - 1] : undefined;
  if (choice && choices.length >= 2 && choices.length <= 9) {
    event.preventDefault();
    choice.click();
  }
});

window.addEventListener('keyup', (event) => {
  if (!isSpace(event)) {
    return;
  }
  window.clearTimeout(spaceTimer);
  spaceTimer = 0;
  if (spaceFired || !session?.handsFree) {
    spaceFired = false;
    return;
  }
  const choices = visibleChoices();
  const only = choices[0];
  if (choices.length === 1 && only) {
    event.preventDefault();
    only.click();
  }
});

window.addEventListener(
  'click',
  (event) => {
    if (!session?.handsFree) {
      return;
    }
    const choices = visibleChoices();
    const only = choices[0];
    if (choices.length !== 1 || !only) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (target.closest('a, button, input, textarea, select, video, summary, label')) {
      return;
    }
    only.click();
  },
  true,
);

function queryFirst(selector: string): HTMLElement | null {
  try {
    const node = document.querySelector(selector);
    return node instanceof HTMLElement ? node : null;
  } catch {
    return null;
  }
}

function hasVisibleMatchWithin(root: ParentNode, selector: string): boolean {
  try {
    return [...root.querySelectorAll(selector)].some(
      (node) => node instanceof HTMLElement && node.dataset.ngdDocked !== 'true' && isVisible(node),
    );
  } catch {
    return false;
  }
}

function isVisible(node: HTMLElement): boolean {
  const style = getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[\s,|]+/)
    .filter((part) => part.length > 0);
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

function isSpace(event: KeyboardEvent): boolean {
  return event.code === 'Space' || event.key === ' ';
}

whenDomReady(() => {
  ensureObserver();
  scheduleScan();
});
