import type { GameDomConfig, GameEngine, GameProfile, StageRule } from '../types/ngd';

const PROFILE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const ENGINES: readonly GameEngine[] = ['Twine / SugarCube', 'Harlowe', 'HTML5', 'Desktop App (.exe / .app)'];

/**
 * Whitelist for imported and parsed profile JSON.
 * Unknown fields are dropped. URLs must be https. Angle brackets are removed
 * from text and selectors, and stage numbers are clamped into the 1–3 bands.
 */
export function validateGameProfile(input: unknown): GameProfile | null {
  if (!isRecord(input) || !isRecord(input.domConfig) || !Array.isArray(input.stageRules)) {
    return null;
  }

  const id = plain(input.id, 64);
  const title = plain(input.title, 80);
  const creator = plain(input.creator, 80);
  const description = plain(input.description, 400);
  const accentHue = typeof input.accentHue === 'string' ? input.accentHue.trim() : '';
  const engine = readEngine(input.engine);
  const domConfig = readDom(input.domConfig);
  const stageRules = input.stageRules.map(readStage).filter((rule): rule is StageRule => rule !== null);

  if (typeof input.officialUrl !== 'string') {
    return null;
  }
  const officialUrl = input.officialUrl.trim();
  const bannerImage = readBannerImage(input.bannerImage);
  if (
    !id ||
    !PROFILE_ID_PATTERN.test(id) ||
    !title ||
    !description ||
    !engine ||
    !domConfig ||
    (officialUrl !== '' && !isHttpsUrl(officialUrl)) ||
    !HEX_COLOR_PATTERN.test(accentHue) ||
    stageRules.length === 0
  ) {
    return null;
  }

  const profile: GameProfile = {
    id,
    title,
    creator,
    engine,
    officialUrl,
    approvalStatus: input.approvalStatus === 'approved' ? 'approved' : 'pending',
    description,
    accentHue,
    domConfig,
    stageRules,
  };
  if (bannerImage) {
    profile.bannerImage = bannerImage;
  }
  return profile;
}

const LOCAL_BANNER_PATTERN = /^profiles\/banners\/[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|webp)$/i;
const APPROVED_BANNER_HOST = 'raw.githubusercontent.com';
const APPROVED_BANNER_PREFIX = '/NaughtyDice/NaughtyGameDeck/';

export function isAllowedBannerImage(value: string): boolean {
  if (value.includes('..') || value.includes('\\') || value.includes('\0')) {
    return false;
  }
  if (LOCAL_BANNER_PATTERN.test(value)) {
    return true;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      (url.port === '' || url.port === '443') &&
      url.hostname === APPROVED_BANNER_HOST &&
      url.pathname.startsWith(APPROVED_BANNER_PREFIX) &&
      /\.(?:png|jpe?g|webp)$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function readBannerImage(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const banner = value.trim().slice(0, 300);
  return isAllowedBannerImage(banner) ? banner : null;
}

function readEngine(value: unknown): GameEngine | null {
  return ENGINES.find((engine) => engine === value) ?? null;
}

function readDom(input: Record<string, unknown>): GameDomConfig | null {
  const passageSelector = plain(input.passageSelector, 120);
  const choiceSelector = plain(input.choiceSelector, 120);
  const mediaSelector = plain(input.mediaSelector, 120);
  const loopLatchSelector = plain(input.loopLatchSelector, 120);
  if (!passageSelector || !choiceSelector || !mediaSelector || !loopLatchSelector) {
    return null;
  }
  return { passageSelector, choiceSelector, mediaSelector, loopLatchSelector };
}

function readStage(input: unknown): StageRule | null {
  if (!isRecord(input)) {
    return null;
  }
  const stage = clampStage(input.stage);
  const label = plain(input.label, 40);
  if (!stage || !label) {
    return null;
  }
  const minArousal = clampInt(readNumber(input.minArousal), 0, 100);
  const maxArousal = clampInt(readNumber(input.maxArousal), 0, 100);
  return {
    stage,
    label,
    passageTags: stringList(input.passageTags, 12, 40),
    bodyKeywords: stringList(input.bodyKeywords, 12, 40),
    minArousal: Math.min(minArousal, maxArousal),
    maxArousal: Math.max(minArousal, maxArousal),
  };
}

function clampStage(value: unknown): 1 | 2 | 3 | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value);
  if (rounded <= 1) {
    return 1;
  }
  if (rounded >= 3) {
    return 3;
  }
  return 2;
}

function plain(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function stringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => plain(item, maxLength))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && !value.includes('<') && !value.includes('>');
  } catch {
    return false;
  }
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number.NaN;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
