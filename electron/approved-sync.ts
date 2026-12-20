import { net } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateGameProfile } from '../src/core/ProfileValidator';
import type { ApprovedSyncResult } from '../src/types/ngd';

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_PROFILE_BYTES = 256 * 1024;
const MAX_PROFILES = 40;

export async function syncOfficialProfiles(options: {
  manifestUrl: string;
  gameIsActive: () => boolean;
  destinationDir: string;
  knownIds: ReadonlySet<string>;
}): Promise<Pick<ApprovedSyncResult, 'ok' | 'added' | 'addedIds' | 'skipped' | 'error'>> {
  if (options.gameIsActive()) {
    return skipped('A game is open. Profile sync waits until you return to the library.');
  }

  let manifest: URL;
  try {
    manifest = new URL(options.manifestUrl);
  } catch {
    return failed('The approved profile list is not a valid https URL.');
  }
  if (!isManifestUrl(manifest)) {
    return failed('The approved profile list is not a valid https URL.');
  }

  let manifestText: string;
  try {
    manifestText = await fetchText(manifest, manifest, MAX_MANIFEST_BYTES);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'TOO_LARGE') {
      return failed('The approved profile list is too large.');
    }
    return failed('Could not reach the approved profile list.');
  }

  const listed = readManifest(manifestText, manifest);
  if (!listed) {
    return failed('The approved profile list could not be read.');
  }

  await fs.mkdir(options.destinationDir, { recursive: true });
  const root = path.resolve(options.destinationDir);
  let added = 0;
  const addedIds: string[] = [];

  for (const entry of listed) {
    if (options.gameIsActive()) {
      return { ok: true, added, addedIds, skipped: true, error: 'A game is open. Profile sync waits until you return to the library.' };
    }
    let profileText: string;
    try {
      profileText = await fetchText(entry.url, manifest, MAX_PROFILE_BYTES);
    } catch {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(profileText) as unknown;
    } catch {
      continue;
    }
    const profile = validateGameProfile(parsed);
    if (!profile || profile.id !== entry.id) {
      continue;
    }
    profile.approvalStatus = 'approved';
    const destination = path.resolve(root, `${profile.id}.json`);
    if (!destination.startsWith(`${root}${path.sep}`)) {
      continue;
    }
    const body = `${JSON.stringify(profile, null, 2)}\n`;
    let previous = '';
    try {
      previous = await fs.readFile(destination, 'utf8');
    } catch {
      previous = '';
    }
    if (previous === body) {
      continue;
    }
    if (options.gameIsActive()) {
      return { ok: true, added, addedIds, skipped: true, error: 'A game is open. Profile sync waits until you return to the library.' };
    }
    const tempPath = `${destination}.tmp`;
    await fs.writeFile(tempPath, body, 'utf8');
    try {
      await fs.rename(tempPath, destination);
    } catch {
      await fs.copyFile(tempPath, destination);
      await fs.unlink(tempPath);
    }
    if (!options.knownIds.has(profile.id)) {
      added += 1;
      addedIds.push(profile.id);
    }
  }

  return { ok: true, added, addedIds, skipped: false, error: '' };
}

function skipped(error: string): Pick<ApprovedSyncResult, 'ok' | 'added' | 'addedIds' | 'skipped' | 'error'> {
  return { ok: false, added: 0, addedIds: [], skipped: true, error };
}

function failed(error: string): Pick<ApprovedSyncResult, 'ok' | 'added' | 'addedIds' | 'skipped' | 'error'> {
  return { ok: false, added: 0, addedIds: [], skipped: false, error };
}

function isManifestUrl(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.hostname === 'raw.githubusercontent.com' &&
    url.pathname.endsWith('/approved-profiles/manifest.json')
  );
}

function isProfileUrl(url: URL, manifest: URL): boolean {
  const folder = manifest.pathname.slice(0, manifest.pathname.lastIndexOf('/') + 1);
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.hostname === manifest.hostname &&
    url.pathname.startsWith(folder) &&
    url.pathname.endsWith('.json') &&
    !url.pathname.endsWith('/manifest.json')
  );
}

function readManifest(raw: string, manifest: URL): { id: string; url: URL }[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { profiles?: unknown }).profiles)) {
    return null;
  }
  const profiles = (parsed as { profiles: unknown[] }).profiles.slice(0, MAX_PROFILES);
  const listed: { id: string; url: URL }[] = [];
  for (const entry of profiles) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as { id?: unknown; path?: unknown };
    if (typeof record.id !== 'string' || typeof record.path !== 'string') {
      continue;
    }
    const id = record.id.trim();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(record.path, manifest);
    } catch {
      continue;
    }
    if (!isProfileUrl(url, manifest)) {
      continue;
    }
    listed.push({ id, url });
  }
  return listed;
}

async function fetchText(url: URL, manifest: URL, maxBytes: number): Promise<string> {
  const response = await net.fetch(url.href, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'NaughtyGameDeck/1.0',
      Accept: 'application/json, text/plain',
    },
    signal: AbortSignal.timeout(12_000),
  });
  let finalUrl: URL;
  try {
    finalUrl = new URL(response.url);
  } catch {
    await response.body?.cancel();
    throw new Error('REJECTED');
  }
  const allowed = url.pathname.endsWith('/manifest.json') ? isManifestUrl(finalUrl) : isProfileUrl(finalUrl, manifest);
  if (!response.ok || !allowed) {
    await response.body?.cancel();
    throw new Error('REJECTED');
  }
  const advertised = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(advertised) && advertised > maxBytes) {
    await response.body?.cancel();
    throw new Error('TOO_LARGE');
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error('TOO_LARGE');
    }
    return bytes.toString('utf8');
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (!value) {
      continue;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('TOO_LARGE');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
