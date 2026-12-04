// Storage for changes made on the website (status, remark, history).
// On Netlify this is Netlify Blobs. For local testing, set LOCAL_STORE_DIR
// to a folder and the data is kept there as JSON files instead.

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const STORE_NAME = 'audit';

function fileStore(dir) {
  const file = (key) => path.join(dir, encodeURIComponent(key) + '.json');
  return {
    async get(key) {
      try {
        return JSON.parse(await readFile(file(key), 'utf8'));
      } catch {
        return null;
      }
    },
    async set(key, value) {
      await mkdir(dir, { recursive: true });
      await writeFile(file(key), JSON.stringify(value));
    },
    async delete(key) {
      await rm(file(key), { force: true });
    },
    async list(prefix) {
      const names = await readdir(dir).catch(() => []);
      return names
        .map((n) => decodeURIComponent(n.replace(/\.json$/, '')))
        .filter((k) => k.startsWith(prefix));
    },
  };
}

async function blobStore() {
  const { getStore } = await import('@netlify/blobs');
  const store = getStore({ name: STORE_NAME, consistency: 'strong' });
  return {
    get: (key) => store.get(key, { type: 'json' }),
    set: (key, value) => store.setJSON(key, value),
    delete: (key) => store.delete(key),
    async list(prefix) {
      const { blobs } = await store.list({ prefix });
      return blobs.map((b) => b.key);
    },
  };
}

let cached;
export async function getAuditStore() {
  if (!cached) {
    cached = process.env.LOCAL_STORE_DIR ? fileStore(process.env.LOCAL_STORE_DIR) : await blobStore();
  }
  return cached;
}
