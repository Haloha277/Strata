import fs from 'fs';
import path from 'path';

const vaultRoot = path.resolve(process.cwd(), 'storage_vault');
const legacyBlobsPath = path.resolve(vaultRoot, '_blobs.json');

if (!fs.existsSync(legacyBlobsPath)) {
  console.log('No legacy storage_vault/_blobs.json found. Nothing to migrate.');
  process.exit(0);
}

const blobs = JSON.parse(fs.readFileSync(legacyBlobsPath, 'utf-8'));
const entries = Object.values(blobs);
console.log(`Found ${entries.length} legacy blob record(s) in storage_vault/_blobs.json.`);

const r2ObjectsDir = path.resolve(vaultRoot, 'r2_objects');
fs.mkdirSync(r2ObjectsDir, { recursive: true });

let copied = 0;
for (const entry of entries) {
  if (!entry || !entry.ownerId || !entry.storageKey) continue;
  const srcPath = path.resolve(vaultRoot, entry.ownerId, entry.storageKey);
  const destPath = path.resolve(r2ObjectsDir, 'users', entry.ownerId, entry.storageKey);
  if (fs.existsSync(srcPath) && !fs.existsSync(destPath)) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
    fs.writeFileSync(
      `${destPath}.meta.json`,
      JSON.stringify({ contentType: entry.mimeType || 'application/octet-stream' }),
      'utf-8'
    );
    copied += 1;
  }
}

console.log(`Copied ${copied} legacy physical blob(s) into storage_vault/r2_objects/users/.`);
console.log('Original legacy files were preserved untouched.');
