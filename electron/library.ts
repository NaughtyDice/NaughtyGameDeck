import { app, BrowserWindow, dialog, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isHttpsUrl,
  sanitizeGameProfile,
  sanitizeLinkedGameEntry,
  sanitizeNgdConfig,
  type DeleteProfileResult,
  type GameDomConfig,
  type GameEngine,
  type GameLaunchedPayload,
  type GameProfile,
  type ImportHtmlResult,
  type ImportProfileResult,
  type LaunchResult,
  type LaunchType,
  type LibraryEntry,
  type LinkedGameEntry,
  type LocateHtmlResult,
  type NgdConfig,
  type OpenUrlResult,
  type SetOfficialPageResult,
  type StageRule,
} from '../src/types/ngd';

const HTML_HEAD_BYTES = 48 * 1024;
const PROFILE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const SUGARCUBE_DOM: GameDomConfig = {
  passageSelector: '.passage',
  choiceSelector: '.passage a.link-internal',
  mediaSelector: "video, img[src$='.gif']",
  loopLatchSelector: 'video[loop]',
};

const HARLOWE_DOM: GameDomConfig = {
  passageSelector: 'tw-passage',
  choiceSelector: 'tw-passage tw-link',
  mediaSelector: "video, img[src$='.gif']",
  loopLatchSelector: 'video[loop]',
};

const STANDARD_STAGE_RULES: StageRule[] = [
  {
    stage: 1,
    label: 'Tease',
    passageTags: ['tease', 'flirt', 'warmup'],
    bodyKeywords: ['tease', 'flirt'],
    minArousal: 0,
    maxArousal: 34,
  },
  {
    stage: 2,
    label: 'Steady Loop',
    passageTags: ['loop', 'steady', 'rhythm'],
    bodyKeywords: ['loop', 'steady'],
    minArousal: 35,
    maxArousal: 69,
  },
  {
    stage: 3,
    label: 'Peak',
    passageTags: ['peak', 'climax', 'finish'],
    bodyKeywords: ['peak', 'climax'],
    minArousal: 70,
    maxArousal: 100,
  },
];

const ACCENT_HUES = ['#A855F7', '#EC4899', '#0EA5E9', '#7C3AED', '#F59E0B', '#14B8A6'];

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export function bundledProfilesDir(): string {
  if (process.env.VITE_DEV_SERVER_URL) {
    return path.join(moduleDir, '../profiles');
  }
  return path.join(process.resourcesPath, 'profiles');
}

export function customProfilesDir(): string {
  return path.join(app.getPath('userData'), 'custom-profiles');
}

export function shippedApprovedProfilesDir(): string {
  if (process.env.VITE_DEV_SERVER_URL) {
    return path.join(moduleDir, '../approved-profiles');
  }
  return path.join(process.resourcesPath, 'approved-profiles');
}

export function approvedProfilesDir(): string {
  return path.join(app.getPath('userData'), 'approved-profiles');
}

async function readProfileFile(filePath: string): Promise<GameProfile | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return sanitizeGameProfile(JSON.parse(raw) as unknown);
  } catch (error) {
    console.error(`Skipped invalid profile ${filePath}`, error);
    return null;
  }
}

async function readProfileDirectory(directory: string): Promise<GameProfile[]> {
  let names: string[] = [];
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code !== 'ENOENT') {
      console.error(`Could not read profiles in ${directory}`, error);
    }
    return [];
  }

  const profiles: GameProfile[] = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.json') || name.toLowerCase() === 'manifest.json') {
      continue;
    }
    const profile = await readProfileFile(path.join(directory, name));
    if (profile) {
      profiles.push(profile);
    }
  }
  return profiles;
}

function isMaintainerMode(): boolean {
  return process.env.NGD_MAINTAINER_MODE === 'true';
}

function isDevBuild(): boolean {
  return !app.isPackaged || isMaintainerMode();
}

function asApproved(profile: GameProfile): GameProfile {
  return { ...profile, approvalStatus: 'approved' };
}

export async function readAllProfiles(): Promise<GameProfile[]> {
  const bundled = await readProfileDirectory(bundledProfilesDir());
  const shipped = (await readProfileDirectory(shippedApprovedProfilesDir())).map(asApproved);
  const approved = (await readProfileDirectory(approvedProfilesDir())).map(asApproved);
  const custom = await readProfileDirectory(customProfilesDir());
  const customIds = new Set(custom.map((profile) => profile.id));
  const merged = new Map<string, GameProfile>();
  for (const profile of [...bundled, ...shipped, ...approved, ...custom]) {
    merged.set(profile.id, profile);
  }
  const profiles = [...merged.values()];
  const visible = isDevBuild()
    ? profiles
    : profiles.filter((profile) => profile.approvalStatus === 'approved' || customIds.has(profile.id));
  return visible.sort((left, right) => left.title.localeCompare(right.title));
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const HTML_EXTENSIONS = new Set(['.html', '.htm']);
const EXECUTABLE_EXTENSIONS = new Set(['.exe', '.app', '.bat', '.sh', '.lnk']);

export function launchTypeForPath(filePath: string): LaunchType | null {
  const extension = path.extname(filePath).toLowerCase();
  if (HTML_EXTENSIONS.has(extension)) {
    return 'html';
  }
  if (EXECUTABLE_EXTENSIONS.has(extension)) {
    return 'executable';
  }
  return null;
}

async function pathIsLaunchable(filePath: string, launchType: LaunchType): Promise<boolean> {
  if (!filePath) {
    return false;
  }
  try {
    const stat = await fs.stat(filePath);
    if (launchType === 'executable' && path.extname(filePath).toLowerCase() === '.app') {
      return stat.isDirectory() || stat.isFile();
    }
    return stat.isFile();
  } catch {
    return false;
  }
}

function coversDir(): string {
  return path.join(app.getPath('userData'), 'covers');
}

function isStoredCover(filePath: string): boolean {
  const root = path.resolve(coversDir());
  const resolved = path.resolve(filePath);
  return resolved.startsWith(`${root}${path.sep}`);
}

async function copyCoverFile(profileId: string, sourcePath: string): Promise<string> {
  const extension = path.extname(sourcePath).toLowerCase();
  const dir = coversDir();
  await fs.mkdir(dir, { recursive: true });
  const savedCoverPath = path.join(dir, `${profileId}-${Date.now()}${extension}`);
  await fs.copyFile(sourcePath, savedCoverPath);
  return savedCoverPath;
}

async function removeStoredCover(filePath: string | undefined): Promise<void> {
  if (!filePath || !isStoredCover(filePath)) {
    return;
  }
  await fs.unlink(filePath).catch(() => undefined);
}

async function pathIsImage(filePath: string): Promise<boolean> {
  if (!IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
    return false;
  }
  return pathIsFile(filePath);
}

async function pathIsFile(filePath: string): Promise<boolean> {
  if (!filePath) {
    return false;
  }
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function buildLibrary(config: NgdConfig): Promise<LibraryEntry[]> {
  const profiles = await readAllProfiles();
  const customIds = await customProfileIds();
  const links = new Map(config.links.map((link) => [link.profileId, link]));
  const entries: LibraryEntry[] = [];
  for (const profile of profiles) {
    const link = links.get(profile.id) ?? null;
    const launchType = link?.launchType === 'executable' ? 'executable' : 'html';
    entries.push({
      profile,
      link,
      fileReady: link ? await pathIsLaunchable(link.localHtmlPath, launchType) : false,
      favorite: link?.favorite === true,
      ignored: link?.ignored === true,
      officialUrl: effectiveOfficialUrl(profile, link),
      custom: customIds.has(profile.id),
      hasCover: link?.customCoverPath ? await pathIsImage(link.customCoverPath) : false,
    });
  }
  return entries;
}

function effectiveOfficialUrl(profile: GameProfile, link: LinkedGameEntry | null): string {
  if (link && typeof link.officialPage === 'string') {
    return link.officialPage;
  }
  return profile.officialUrl;
}

async function customProfileIds(): Promise<Set<string>> {
  const profiles = await readProfileDirectory(customProfilesDir());
  return new Set(profiles.map((profile) => profile.id));
}

function nextLink(
  profileId: string,
  current: LinkedGameEntry | undefined,
  patch: {
    localHtmlPath?: string;
    launchType?: LaunchType;
    handsFreeDefault?: boolean;
    lastPlayed?: string;
    favorite?: boolean;
    ignored?: boolean;
    officialPage?: string;
    customCoverPath?: string;
  },
): LinkedGameEntry {
  const entry: LinkedGameEntry = {
    profileId,
    localHtmlPath: patch.localHtmlPath ?? current?.localHtmlPath ?? '',
    launchType: patch.launchType ?? current?.launchType ?? 'html',
    handsFreeDefault: patch.handsFreeDefault ?? current?.handsFreeDefault === true,
  };
  const lastPlayed = patch.lastPlayed ?? current?.lastPlayed;
  if (lastPlayed) {
    entry.lastPlayed = lastPlayed;
  }
  const favorite = patch.favorite ?? current?.favorite === true;
  if (favorite) {
    entry.favorite = true;
  }
  const ignored = patch.ignored ?? current?.ignored === true;
  if (ignored) {
    entry.ignored = true;
  }
  const officialPage = patch.officialPage !== undefined ? patch.officialPage : current?.officialPage;
  if (typeof officialPage === 'string') {
    entry.officialPage = officialPage;
  }
  const cover = patch.customCoverPath !== undefined ? patch.customCoverPath : current?.customCoverPath;
  if (cover) {
    entry.customCoverPath = cover;
  }
  return entry;
}

function findEntry(entries: LibraryEntry[], profileId: string): LibraryEntry | undefined {
  return entries.find((entry) => entry.profile.id === profileId);
}

export function upsertLink(config: NgdConfig, next: LinkedGameEntry): NgdConfig {
  const links = config.links.filter((link) => link.profileId !== next.profileId);
  links.push(next);
  return sanitizeNgdConfig({ ...config, links });
}

export async function locateLocalHtml(
  parent: BrowserWindow | null,
  config: NgdConfig,
  profileId: string,
): Promise<{ config: NgdConfig; result: LocateHtmlResult }> {
  const entries = await buildLibrary(config);
  const entry = findEntry(entries, profileId);
  if (!entry) {
    return { config, result: { ok: false, error: 'UNKNOWN_PROFILE' } };
  }

  const dialogOptions = {
    title: `Locate HTML for ${entry.profile.title}`,
    properties: ['openFile'] as 'openFile'[],
    filters: [
      { name: 'Local games', extensions: ['html', 'htm', 'exe', 'app', 'bat', 'sh', 'lnk'] },
    ],
  };
  const picked = parent
    ? await dialog.showOpenDialog(parent, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  const selected = picked.filePaths[0];
  if (picked.canceled || !selected) {
    return { config, result: { ok: false, error: 'CANCELLED' } };
  }
  const pickedType = launchTypeForPath(selected);
  if (!pickedType || !(await pathIsLaunchable(selected, pickedType))) {
    return { config, result: { ok: false, error: 'FILE_NOT_FOUND' } };
  }
  const linked = sanitizeLinkedGameEntry(
    nextLink(profileId, entry.link ?? undefined, { localHtmlPath: selected, launchType: pickedType }),
  ) ?? nextLink(profileId, entry.link ?? undefined, { localHtmlPath: selected, launchType: pickedType });

  return {
    config: upsertLink(config, linked),
    result: { ok: true, entry: linked },
  };
}

export function unlinkLocalHtml(config: NgdConfig, profileId: string): NgdConfig {
  return sanitizeNgdConfig({
    ...config,
    links: config.links.map((link) =>
      link.profileId === profileId ? { ...link, localHtmlPath: '' } : link,
    ),
  });
}

export function setHandsFree(config: NgdConfig, profileId: string, enabled: boolean): NgdConfig {
  const current = config.links.find((link) => link.profileId === profileId);
  return upsertLink(config, nextLink(profileId, current, { handsFreeDefault: enabled }));
}

export async function toggleIgnore(config: NgdConfig, profileId: string): Promise<NgdConfig | null> {
  const entries = await buildLibrary(config);
  if (!findEntry(entries, profileId)) {
    return null;
  }
  const current = config.links.find((link) => link.profileId === profileId);
  return upsertLink(config, nextLink(profileId, current, { ignored: current?.ignored !== true }));
}

export async function toggleFavorite(config: NgdConfig, profileId: string): Promise<NgdConfig | null> {
  const entries = await buildLibrary(config);
  if (!findEntry(entries, profileId)) {
    return null;
  }
  const current = config.links.find((link) => link.profileId === profileId);
  return upsertLink(config, nextLink(profileId, current, { favorite: current?.favorite !== true }));
}

export async function openOfficialUrl(config: NgdConfig, profileId: string): Promise<OpenUrlResult> {
  const entries = await buildLibrary(config);
  const entry = findEntry(entries, profileId);
  if (!entry || !isHttpsUrl(entry.officialUrl)) {
    return { ok: false, error: entry ? 'INVALID_URL' : 'NOT_IN_LIBRARY' };
  }
  await shell.openExternal(entry.officialUrl);
  return { ok: true };
}

export async function setOfficialPage(
  config: NgdConfig,
  profileId: string,
  url: string,
): Promise<{ config: NgdConfig; result: SetOfficialPageResult }> {
  const page = url.trim().slice(0, 300);
  if (page !== '' && !isHttpsUrl(page)) {
    return { config, result: { ok: false, error: 'Paste an https URL, or leave it empty to clear the link.' } };
  }
  const entries = await buildLibrary(config);
  if (!findEntry(entries, profileId)) {
    return { config, result: { ok: false, error: 'That profile is not in the library.' } };
  }
  const current = config.links.find((link) => link.profileId === profileId);
  const nextConfig = upsertLink(config, nextLink(profileId, current, { officialPage: page }));
  return { config: nextConfig, result: { ok: true, entries: await buildLibrary(nextConfig) } };
}

export async function deleteCustomProfile(
  config: NgdConfig,
  profileId: string,
): Promise<{ config: NgdConfig; result: DeleteProfileResult }> {
  const entries = await buildLibrary(config);
  const entry = findEntry(entries, profileId);
  if (!entry?.custom) {
    return { config, result: { ok: false, error: 'Only a custom imported profile can be removed.' } };
  }

  const directory = path.resolve(customProfilesDir());
  let names: string[] = [];
  try {
    names = await fs.readdir(directory);
  } catch {
    return { config, result: { ok: false, error: 'The custom profile file is already gone.' } };
  }
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.json')) {
      continue;
    }
    const filePath = path.resolve(directory, name);
    if (!filePath.startsWith(`${directory}${path.sep}`)) {
      continue;
    }
    const profile = await readProfileFile(filePath);
    if (profile?.id === profileId) {
      await fs.unlink(filePath);
    }
  }

  const stillPresent = (await readAllProfiles()).some((profile) => profile.id === profileId);
  if (!stillPresent) {
    await removeStoredCover(entry.link?.customCoverPath);
  }
  const nextConfig = stillPresent
    ? config
    : sanitizeNgdConfig({
        ...config,
        links: config.links.filter((link) => link.profileId !== profileId),
      });
  return { config: nextConfig, result: { ok: true, entries: await buildLibrary(nextConfig) } };
}

function profileJsonPath(directory: string, profileId: string): string | null {
  if (!PROFILE_ID_PATTERN.test(profileId)) {
    return null;
  }
  const root = path.resolve(directory);
  const filePath = path.resolve(root, `${profileId}.json`);
  if (!filePath.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return filePath;
}

async function writeJsonFile(filePath: string, value: unknown): Promise<void> {
  const body = `${JSON.stringify(value, null, 2)}\n`;
  const tempPath = `${filePath}.tmp`;
  await fs.writeFile(tempPath, body, 'utf8');
  try {
    await fs.rename(tempPath, filePath);
  } catch {
    await fs.copyFile(tempPath, filePath);
    await fs.unlink(tempPath);
  }
}

async function readStarterProfile(profileId: string): Promise<GameProfile | null> {
  const filePath = profileJsonPath(bundledProfilesDir(), profileId);
  if (!filePath) {
    return null;
  }
  return readProfileFile(filePath);
}

async function readApprovedManifest(): Promise<{ version: number; profiles: { id: string; path: string }[] }> {
  const manifestPath = path.join(shippedApprovedProfilesDir(), 'manifest.json');
  try {
    const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { profiles?: unknown }).profiles)) {
      return { version: 1, profiles: [] };
    }
    const profiles = (parsed as { profiles: unknown[] }).profiles.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') {
        return [];
      }
      const record = entry as { id?: unknown; path?: unknown };
      if (typeof record.id !== 'string' || typeof record.path !== 'string') {
        return [];
      }
      return [{ id: record.id, path: record.path }];
    });
    return { version: 1, profiles };
  } catch {
    return { version: 1, profiles: [] };
  }
}

async function writeApprovedManifest(profiles: { id: string; path: string }[]): Promise<void> {
  const directory = shippedApprovedProfilesDir();
  await fs.mkdir(directory, { recursive: true });
  await writeJsonFile(path.join(directory, 'manifest.json'), { version: 1, profiles });
}

async function unlinkIfMissing(filePath: string | null): Promise<void> {
  if (!filePath) {
    return;
  }
  try {
    await fs.unlink(filePath);
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code !== 'ENOENT') {
      throw error;
    }
  }
}

export async function setStarterOfficialUrl(
  config: NgdConfig,
  profileId: string,
  url: string,
): Promise<{ config: NgdConfig; result: SetOfficialPageResult }> {
  if (!isDevBuild()) {
    return { config, result: { ok: false, error: 'Profile URLs can be set only in maintainer mode.' } };
  }
  const page = url.trim();
  if (page !== '' && !isHttpsUrl(page)) {
    return { config, result: { ok: false, error: 'Paste an https URL, or leave it empty to clear the link.' } };
  }
  const profile = await readStarterProfile(profileId);
  const filePath = profileJsonPath(bundledProfilesDir(), profileId);
  if (!profile || !filePath) {
    return { config, result: { ok: false, error: 'That starter profile is not on disk.' } };
  }
  const next = sanitizeGameProfile({ ...profile, officialUrl: page });
  if (!next) {
    return { config, result: { ok: false, error: 'That profile could not be saved.' } };
  }
  await writeJsonFile(filePath, next);
  return { config, result: { ok: true, entries: await buildLibrary(config) } };
}

export async function approveStarterProfile(
  config: NgdConfig,
  profileId: string,
): Promise<{ config: NgdConfig; result: SetOfficialPageResult }> {
  if (!isDevBuild()) {
    return { config, result: { ok: false, error: 'Profiles can be published only in maintainer mode.' } };
  }
  const profile = await readStarterProfile(profileId);
  const sourcePath = profileJsonPath(bundledProfilesDir(), profileId);
  const approvedPath = profileJsonPath(shippedApprovedProfilesDir(), profileId);
  if (!profile || !sourcePath || !approvedPath) {
    return { config, result: { ok: false, error: 'That starter profile is not on disk.' } };
  }
  const published = sanitizeGameProfile({ ...profile, approvalStatus: 'approved' });
  if (!published) {
    return { config, result: { ok: false, error: 'That profile could not be published.' } };
  }
  await writeJsonFile(sourcePath, published);
  await fs.mkdir(shippedApprovedProfilesDir(), { recursive: true });
  await writeJsonFile(approvedPath, published);
  const manifest = await readApprovedManifest();
  const profiles = manifest.profiles.filter((entry) => entry.id !== published.id);
  profiles.push({ id: published.id, path: `${published.id}.json` });
  profiles.sort((left, right) => left.id.localeCompare(right.id));
  await writeApprovedManifest(profiles);
  return { config, result: { ok: true, entries: await buildLibrary(config) } };
}

export async function removeStarterProfile(
  config: NgdConfig,
  profileId: string,
): Promise<{ config: NgdConfig; result: DeleteProfileResult }> {
  if (!isDevBuild()) {
    return { config, result: { ok: false, error: 'Profiles can be removed only in maintainer mode.' } };
  }
  if (!PROFILE_ID_PATTERN.test(profileId)) {
    return { config, result: { ok: false, error: 'That profile is not in the library.' } };
  }
  await unlinkIfMissing(profileJsonPath(bundledProfilesDir(), profileId));
  await unlinkIfMissing(profileJsonPath(shippedApprovedProfilesDir(), profileId));
  await unlinkIfMissing(profileJsonPath(approvedProfilesDir(), profileId));
  const manifest = await readApprovedManifest();
  await writeApprovedManifest(manifest.profiles.filter((entry) => entry.id !== profileId));
  const nextConfig = sanitizeNgdConfig({
    ...config,
    links: config.links.filter((link) => link.profileId !== profileId),
  });
  return { config: nextConfig, result: { ok: true, entries: await buildLibrary(nextConfig) } };
}

export async function launchGame(
  config: NgdConfig,
  profileId: string,
): Promise<{ config: NgdConfig; result: LaunchResult; launched: GameLaunchedPayload | null }> {
  const entries = await buildLibrary(config);
  const entry = findEntry(entries, profileId);
  if (!entry) {
    return { config, result: { ok: false, error: 'UNKNOWN_PROFILE', profileId }, launched: null };
  }
  const htmlPath = entry.link?.localHtmlPath ?? '';
  if (!htmlPath) {
    return { config, result: { ok: false, error: 'NOT_LINKED', profileId }, launched: null };
  }
  const launchType = entry.link?.launchType === 'executable' ? 'executable' : 'html';
  if (!(await pathIsLaunchable(htmlPath, launchType))) {
    return { config, result: { ok: false, error: 'FILE_NOT_FOUND', profileId }, launched: null };
  }

  const playedAt = new Date().toISOString();
  const link = nextLink(profileId, entry.link ?? undefined, {
    localHtmlPath: htmlPath,
    lastPlayed: playedAt,
  });
  const nextConfig = upsertLink(config, link);
  const refreshed = await buildLibrary(nextConfig);
  const ready = findEntry(refreshed, profileId);
  if (!ready) {
    return { config: nextConfig, result: { ok: false, error: 'UNKNOWN_PROFILE', profileId }, launched: null };
  }
  return {
    config: nextConfig,
    result: { ok: true, entry: ready },
    launched: {
      profileId,
      title: ready.profile.title,
      localHtmlPath: htmlPath,
      handsFreeDefault: link.handsFreeDefault,
      launchType: link.launchType,
    },
  };
}

export async function importCustomProfile(
  parent: BrowserWindow | null,
  config: NgdConfig,
): Promise<{ config: NgdConfig; result: ImportProfileResult }> {
  const dialogOptions = {
    title: 'Import custom NGD profile',
    properties: ['openFile'] as 'openFile'[],
    filters: [{ name: 'NGD Profile', extensions: ['json'] }],
  };
  const picked = parent
    ? await dialog.showOpenDialog(parent, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  const selected = picked.filePaths[0];
  if (picked.canceled || !selected) {
    return { config, result: { ok: false, error: 'Import cancelled.' } };
  }

  const profile = await readProfileFile(selected);
  if (!profile) {
    return { config, result: { ok: false, error: 'That JSON is not a valid NGD game profile.' } };
  }

  const destinationDir = customProfilesDir();
  await fs.mkdir(destinationDir, { recursive: true });
  const destination = path.join(destinationDir, `${profile.id}.json`);
  await fs.writeFile(destination, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');
  return { config, result: { ok: true, entries: await buildLibrary(config) } };
}

export async function setGameCoverImage(
  parent: BrowserWindow | null,
  config: NgdConfig,
  profileId: string,
): Promise<{ config: NgdConfig; result: SetOfficialPageResult }> {
  const entries = await buildLibrary(config);
  if (!findEntry(entries, profileId)) {
    return { config, result: { ok: false, error: 'That profile is not in the library.' } };
  }
  const dialogOptions = {
    title: 'Choose a local cover image',
    properties: ['openFile'] as 'openFile'[],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  };
  const picked = parent
    ? await dialog.showOpenDialog(parent, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  const selected = picked.filePaths[0];
  if (picked.canceled || !selected) {
    return { config, result: { ok: false, error: 'Cover cancelled.' } };
  }
  if (!(await pathIsImage(selected))) {
    return { config, result: { ok: false, error: 'Choose a png, jpg, or webp image you already have.' } };
  }
  const current = config.links.find((link) => link.profileId === profileId);
  const savedCoverPath = await copyCoverFile(profileId, selected);
  const nextConfig = upsertLink(config, nextLink(profileId, current, { customCoverPath: savedCoverPath }));
  if (current?.customCoverPath && current.customCoverPath !== savedCoverPath) {
    await removeStoredCover(current.customCoverPath);
  }
  return { config: nextConfig, result: { ok: true, entries: await buildLibrary(nextConfig) } };
}

export async function clearGameCover(config: NgdConfig, profileId: string): Promise<NgdConfig> {
  const current = config.links.find((link) => link.profileId === profileId);
  await removeStoredCover(current?.customCoverPath);
  return upsertLink(config, nextLink(profileId, current, { customCoverPath: '' }));
}

export async function addLocalGame(
  parent: BrowserWindow | null,
  config: NgdConfig,
): Promise<{ config: NgdConfig; result: ImportHtmlResult }> {
  const dialogOptions = {
    title: 'Add a local game',
    properties: ['openFile'] as 'openFile'[],
    filters: [
      { name: 'Local games', extensions: ['html', 'htm', 'exe', 'app', 'bat', 'sh', 'lnk'] },
      { name: 'HTML / Twine', extensions: ['html', 'htm'] },
      { name: 'Desktop games', extensions: ['exe', 'app', 'bat', 'sh', 'lnk'] },
    ],
  };
  const picked = parent
    ? await dialog.showOpenDialog(parent, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  const selected = picked.filePaths[0];
  if (picked.canceled || !selected) {
    return { config, result: { ok: false, error: 'Import cancelled.' } };
  }
  const launchType = launchTypeForPath(selected);
  if (!launchType || !(await pathIsLaunchable(selected, launchType))) {
    return { config, result: { ok: false, error: 'Choose an HTML file or a desktop game you already have.' } };
  }

  const built = launchType === 'html' ? await profileFromHtml(selected) : await profileFromExecutable(selected);
  if (!built) {
    return { config, result: { ok: false, error: 'Could not build a profile from that file.' } };
  }

  const destinationDir = customProfilesDir();
  await fs.mkdir(destinationDir, { recursive: true });
  const destination = path.join(destinationDir, `${built.id}.json`);
  await fs.writeFile(destination, `${JSON.stringify(built, null, 2)}\n`, 'utf8');

  const linked: LinkedGameEntry = {
    profileId: built.id,
    localHtmlPath: selected,
    launchType,
    handsFreeDefault: false,
  };
  const nextConfig = upsertLink(config, linked);
  return {
    config: nextConfig,
    result: {
      ok: true,
      entries: await buildLibrary(nextConfig),
      profileId: built.id,
      title: built.title,
    },
  };
}

async function readHtmlHead(filePath: string): Promise<string | null> {
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(filePath, 'r');
    const buffer = Buffer.alloc(HTML_HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    console.error(`Could not read HTML head ${filePath}`, error);
    return null;
  } finally {
    await handle?.close();
  }
}

async function profileFromHtml(filePath: string): Promise<GameProfile | null> {
  const head = await readHtmlHead(filePath);
  if (head === null) {
    return null;
  }
  const title = detectTitle(head, filePath);
  return buildImportedProfile(title, detectEngine(head), await nextProfileId(title), 'html');
}

async function profileFromExecutable(filePath: string): Promise<GameProfile | null> {
  const title = cleanedFilename(filePath).slice(0, 80);
  return buildImportedProfile(title, 'Desktop App (.exe / .app)', await nextProfileId(title), 'executable');
}

function detectEngine(head: string): GameEngine {
  return /format\s*=\s*(["'])Harlowe\1/i.test(head) ? 'Harlowe' : 'Twine / SugarCube';
}

function detectTitle(head: string, filePath: string): string {
  const story = head.match(/<tw-storydata\b[^>]*\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const storyName = decodeHtml(story?.[1] ?? story?.[2] ?? '').trim();
  if (storyName) {
    return storyName.slice(0, 80);
  }
  const titleTag = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = decodeHtml(titleTag?.[1] ?? '')
    .replace(/<[^>]+>/g, '')
    .trim();
  if (pageTitle) {
    return pageTitle.slice(0, 80);
  }
  return cleanedFilename(filePath).slice(0, 80);
}

function cleanedFilename(filePath: string): string {
  const base = path.basename(filePath).replace(/\.(html|htm|exe|app|bat|sh|lnk)$/i, '');
  const cleaned = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'Local HTML game';
}

function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, digits: string) => codePoint(Number.parseInt(digits, 10)));
}

function codePoint(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '';
  }
  try {
    return String.fromCodePoint(value);
  } catch {
    return '';
  }
}

function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'local-game';
}

async function nextProfileId(title: string): Promise<string> {
  const stamp = Date.now().toString();
  const base = `${slugify(title)}-${stamp}`.slice(0, 64).replace(/-+$/g, '');
  const existing = new Set((await readAllProfiles()).map((profile) => profile.id));
  if (!existing.has(base) && PROFILE_ID_PATTERN.test(base)) {
    return base;
  }
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base.slice(0, 60)}-${index}`;
    if (!existing.has(candidate) && PROFILE_ID_PATTERN.test(candidate)) {
      return candidate;
    }
  }
  return `local-game-${stamp}`;
}

function buildImportedProfile(title: string, engine: GameEngine, id: string, launchType: LaunchType): GameProfile | null {
  const hueIndex = [...title].reduce((sum, char) => sum + char.charCodeAt(0), 0) % ACCENT_HUES.length;
  const desktop = launchType === 'executable';
  return sanitizeGameProfile({
    id,
    title,
    creator: 'Local file',
    engine,
    officialUrl: '',
    approvalStatus: 'approved',
    description: desktop
      ? 'Launches the desktop file you already have. NGD does not download this game.'
      : 'Imported from a local HTML file you already have. NGD did not download this game.',
    accentHue: ACCENT_HUES[hueIndex] ?? '#A855F7',
    domConfig: engine === 'Harlowe' ? HARLOWE_DOM : SUGARCUBE_DOM,
    stageRules: STANDARD_STAGE_RULES,
  });
}
