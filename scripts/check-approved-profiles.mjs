import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const approvedDir = path.join(root, 'approved-profiles');
const manifestPath = path.join(approvedDir, 'manifest.json');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function officialUrlOk(value) {
  if (value === undefined || value === null || value === '') {
    return true;
  }
  return typeof value === 'string' && value.startsWith('https://');
}

async function readJson(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    fail(`Could not read ${path.relative(root, filePath)}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function assertApprovedProfile(label, profile) {
  if (!profile || typeof profile !== 'object') {
    fail(`${label} is not a profile object.`);
  }
  if (profile.approvalStatus !== 'approved') {
    fail(`${label} has approvalStatus ${JSON.stringify(profile.approvalStatus)}; release builds require "approved".`);
  }
  if (!officialUrlOk(profile.officialUrl)) {
    fail(`${label} has a non-empty officialUrl that does not start with https://.`);
  }
}

const manifest = await readJson(manifestPath);
if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.profiles)) {
  fail('approved-profiles/manifest.json must contain a profiles array.');
}

const names = (await fs.readdir(approvedDir)).filter((name) => name.toLowerCase().endsWith('.json'));
const profileFiles = names.filter((name) => name.toLowerCase() !== 'manifest.json');

for (const entry of manifest.profiles) {
  if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string' || entry.path.trim() === '') {
    fail('approved-profiles/manifest.json contains a profile entry without a path.');
  }
  const fileName = path.basename(entry.path);
  const profile = await readJson(path.join(approvedDir, fileName));
  assertApprovedProfile(`approved-profiles/${fileName}`, profile);
}

for (const fileName of profileFiles) {
  const profile = await readJson(path.join(approvedDir, fileName));
  assertApprovedProfile(`approved-profiles/${fileName}`, profile);
}

console.log(
  manifest.profiles.length === 0 && profileFiles.length === 0
    ? 'approved-profiles is empty and ready for the first creator reply.'
    : `approved-profiles check passed (${profileFiles.length} profile file(s)).`,
);
