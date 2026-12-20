import { validateGameProfile } from '../core/ProfileValidator';

export type ControlMode = 'intiface' | 'manual-dial';

export type HudStage = 0 | 1 | 2 | 3;

export type AppRoute = 'library' | 'calibration' | 'about';

export interface SafetyLimits {
  calibrated: boolean;
  /** Hard intensity ceiling, default 65, range 10–100%. */
  maxIntensityCap: number;
  /** Hard BPM ceiling, default 140, range 60–180. */
  maxBpmCap: number;
  /** Linear stroke floor, default 15, range 0–45%. */
  strokeMin: number;
  /** Linear stroke ceiling, default 80, range 55–100%. */
  strokeMax: number;
}

export interface HudState {
  stage: HudStage;
  bpm: number;
  intensity: number;
  mode: ControlMode;
  autoScrollSpeed: number;
  collapsed: boolean;
}

export type GameEngine = 'Twine / SugarCube' | 'Harlowe' | 'HTML5' | 'Desktop App (.exe / .app)';

export type LaunchType = 'html' | 'executable';

export interface StageRule {
  stage: 1 | 2 | 3;
  label: string;
  passageTags: string[];
  bodyKeywords: string[];
  minArousal: number;
  maxArousal: number;
}

export interface GameDomConfig {
  passageSelector: string;
  choiceSelector: string;
  mediaSelector: string;
  loopLatchSelector: string;
}

export type ApprovalStatus = 'pending' | 'approved';

export interface GameProfile {
  id: string;
  title: string;
  creator: string;
  engine: GameEngine;
  /** Manual creator page. Empty until a maintainer pastes an https URL. */
  officialUrl: string;
  approvalStatus: ApprovalStatus;
  description: string;
  accentHue: string;
  /** Maintainer 1280×720 banner: `profiles/banners/...` or an approved GitHub raw URL. */
  bannerImage?: string;
  domConfig: GameDomConfig;
  stageRules: StageRule[];
}

export interface LinkedGameEntry {
  profileId: string;
  localHtmlPath: string;
  launchType: LaunchType;
  lastPlayed?: string;
  handsFreeDefault: boolean;
  favorite?: boolean;
  /** Hidden from the main shelf until the player restores it. */
  ignored?: boolean;
  /** User-saved creator page. Empty string clears a bundled URL. */
  officialPage?: string;
  /** Local image the user picked. Never bundled artwork. */
  customCoverPath?: string;
}

export interface LibraryEntry {
  profile: GameProfile;
  link: LinkedGameEntry | null;
  fileReady: boolean;
  favorite: boolean;
  ignored: boolean;
  /** Effective https page: the saved config URL, otherwise the profile URL. */
  officialUrl: string;
  /** True when this card comes from userData/custom-profiles. */
  custom: boolean;
  /** True when the saved cover file is still on disk. */
  hasCover: boolean;
}

export interface GameLaunchedPayload {
  profileId: string;
  title: string;
  localHtmlPath: string;
  handsFreeDefault: boolean;
  launchType: LaunchType;
}

export interface GameViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GameViewLaunch {
  fileUrl: string;
  preloadUrl: string;
}

export interface GameSessionUpdate {
  handsFree: boolean;
  autoScrollSpeed: number;
}

export type GameGuestSignal =
  | { type: 'heartbeat' }
  | { type: 'stage'; stage: HudStage }
  | { type: 'panic' };

export type LaunchResult =
  | { ok: true; entry: LibraryEntry }
  | { ok: false; error: 'FILE_NOT_FOUND' | 'NOT_LINKED' | 'UNKNOWN_PROFILE' | 'LAUNCH_FAILED'; profileId: string };

export type LocateHtmlResult =
  | { ok: true; entry: LinkedGameEntry }
  | { ok: false; error: 'CANCELLED' | 'UNKNOWN_PROFILE' | 'FILE_NOT_FOUND' };

export type OpenUrlResult = { ok: true } | { ok: false; error: 'INVALID_URL' | 'NOT_IN_LIBRARY' };

export type SetOfficialPageResult =
  | { ok: true; entries: LibraryEntry[] }
  | { ok: false; error: string };

export type DeleteProfileResult =
  | { ok: true; entries: LibraryEntry[] }
  | { ok: false; error: string };

export type ImportProfileResult =
  | { ok: true; entries: LibraryEntry[] }
  | { ok: false; error: string };

export type ImportHtmlResult =
  | { ok: true; entries: LibraryEntry[]; profileId: string; title: string }
  | { ok: false; error: string };

export interface ApprovedSyncResult {
  ok: boolean;
  added: number;
  addedIds: string[];
  localCatalog: boolean;
  skipped: boolean;
  error: string;
  entries: LibraryEntry[];
}

export interface ApprovedNotice {
  added: number;
  addedIds: string[];
}

export function approvedShelfToast(count: number): string {
  return `✨ ${count} new approved game profiles added to your shelf`;
}

export type LibraryFilter = 'all' | 'favorites' | 'ready' | 'discover' | 'hidden';

export type LibrarySort = 'favorites-ready' | 'recent' | 'title' | 'engine';

export type LibraryDensity = 'comfortable' | 'compact';

export interface NgdConfig {
  safetyLimits: SafetyLimits;
  hud: HudState;
  links: LinkedGameEntry[];
}

export interface SafetyRange {
  min: number;
  max: number;
  default: number;
}

export const SAFETY_RANGES = {
  maxIntensityCap: { min: 10, max: 100, default: 65 },
  maxBpmCap: { min: 60, max: 180, default: 140 },
  strokeMin: { min: 0, max: 45, default: 15 },
  strokeMax: { min: 55, max: 100, default: 80 },
} as const satisfies Record<string, SafetyRange>;

export const DEFAULT_SAFETY_LIMITS: SafetyLimits = {
  calibrated: false,
  maxIntensityCap: SAFETY_RANGES.maxIntensityCap.default,
  maxBpmCap: SAFETY_RANGES.maxBpmCap.default,
  strokeMin: SAFETY_RANGES.strokeMin.default,
  strokeMax: SAFETY_RANGES.strokeMax.default,
};

export const DEFAULT_HUD_STATE: HudState = {
  stage: 0,
  bpm: 0,
  intensity: 0,
  mode: 'intiface',
  autoScrollSpeed: 3,
  collapsed: false,
};

export const DEFAULT_NGD_CONFIG: NgdConfig = {
  safetyLimits: DEFAULT_SAFETY_LIMITS,
  hud: DEFAULT_HUD_STATE,
  links: [],
};

const PROFILE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TFINDEX_HOSTS = new Set(['tfindex.org', 'www.tfindex.org', 'tfindex.com', 'www.tfindex.com']);

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

export function isTfindexCardUrl(value: string): boolean {
  if (!isHttpsUrl(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    if (url.port !== '' && url.port !== '443') {
      return false;
    }
    return TFINDEX_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function sanitizeGameProfile(input: unknown): GameProfile | null {
  return validateGameProfile(input);
}

export function sanitizeLinkedGameEntry(input: unknown): LinkedGameEntry | null {
  if (!isRecord(input)) {
    return null;
  }
  const profileId = readString(input.profileId, 64);
  if (!profileId || !PROFILE_ID_PATTERN.test(profileId)) {
    return null;
  }
  const localHtmlPath = typeof input.localHtmlPath === 'string' ? input.localHtmlPath : '';
  const handsFreeDefault = input.handsFreeDefault === true;
  const entry: LinkedGameEntry = {
    profileId,
    localHtmlPath,
    launchType: input.launchType === 'executable' ? 'executable' : 'html',
    handsFreeDefault,
  };
  if (typeof input.lastPlayed === 'string' && input.lastPlayed.trim() !== '') {
    entry.lastPlayed = input.lastPlayed.trim().slice(0, 40);
  }
  if (input.favorite === true) {
    entry.favorite = true;
  }
  if (input.ignored === true) {
    entry.ignored = true;
  }
  if (typeof input.officialPage === 'string') {
    const page = input.officialPage.trim().slice(0, 300);
    if (page === '' || isHttpsUrl(page)) {
      entry.officialPage = page;
    }
  }
  if (typeof input.customCoverPath === 'string') {
    const cover = input.customCoverPath.trim().slice(0, 500);
    if (cover !== '' && !cover.includes('\0')) {
      entry.customCoverPath = cover;
    }
  }
  return entry;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

export function clampInt(value: number, min: number, max: number): number {
  return Math.round(clampNumber(value, min, max));
}

export function sanitizeSafetyLimits(input: unknown): SafetyLimits {
  const source = isRecord(input) ? input : {};
  const maxIntensityCap = clampInt(
    readNumber(source.maxIntensityCap, DEFAULT_SAFETY_LIMITS.maxIntensityCap),
    SAFETY_RANGES.maxIntensityCap.min,
    SAFETY_RANGES.maxIntensityCap.max,
  );
  const maxBpmCap = clampInt(
    readNumber(source.maxBpmCap, DEFAULT_SAFETY_LIMITS.maxBpmCap),
    SAFETY_RANGES.maxBpmCap.min,
    SAFETY_RANGES.maxBpmCap.max,
  );
  const strokeMin = clampInt(
    readNumber(source.strokeMin, DEFAULT_SAFETY_LIMITS.strokeMin),
    SAFETY_RANGES.strokeMin.min,
    SAFETY_RANGES.strokeMin.max,
  );
  const strokeMax = clampInt(
    readNumber(source.strokeMax, DEFAULT_SAFETY_LIMITS.strokeMax),
    SAFETY_RANGES.strokeMax.min,
    SAFETY_RANGES.strokeMax.max,
  );

  return {
    calibrated: source.calibrated === true,
    maxIntensityCap,
    maxBpmCap,
    strokeMin: Math.min(strokeMin, strokeMax - 1),
    strokeMax: Math.max(strokeMax, strokeMin + 1),
  };
}

export function sanitizeHudState(input: unknown, limits: SafetyLimits): HudState {
  const source = isRecord(input) ? input : {};
  const stageValue = readNumber(source.stage, DEFAULT_HUD_STATE.stage);
  const stage: HudStage = stageValue === 1 || stageValue === 2 || stageValue === 3 ? stageValue : 0;
  const mode: ControlMode = source.mode === 'manual-dial' ? 'manual-dial' : 'intiface';

  return {
    stage,
    bpm: clampInt(readNumber(source.bpm, DEFAULT_HUD_STATE.bpm), 0, limits.maxBpmCap),
    intensity: clampInt(readNumber(source.intensity, DEFAULT_HUD_STATE.intensity), 0, limits.maxIntensityCap),
    mode,
    autoScrollSpeed: clampInt(readNumber(source.autoScrollSpeed, DEFAULT_HUD_STATE.autoScrollSpeed), 0, 10),
    collapsed: source.collapsed === true,
  };
}

export function sanitizeNgdConfig(input: unknown): NgdConfig {
  const source = isRecord(input) ? input : {};
  const safetyLimits = sanitizeSafetyLimits(source.safetyLimits);
  const links = Array.isArray(source.links)
    ? source.links.map(sanitizeLinkedGameEntry).filter((entry): entry is LinkedGameEntry => entry !== null)
    : [];
  return {
    safetyLimits,
    hud: sanitizeHudState(source.hud, safetyLimits),
    links: dedupeLinks(links),
  };
}

function dedupeLinks(links: LinkedGameEntry[]): LinkedGameEntry[] {
  const byId = new Map<string, LinkedGameEntry>();
  for (const link of links) {
    byId.set(link.profileId, link);
  }
  return [...byId.values()];
}

function readString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLength);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' ? value : fallback;
}
