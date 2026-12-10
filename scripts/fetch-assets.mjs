#!/usr/bin/env node
// Prepares the large, third-party runtime assets that are NOT stored in git:
//   * MediaPipe Tasks Vision WASM  -> copied from node_modules (pinned by package-lock)
//   * face_landmarker.task model   -> downloaded once from Google's model bucket
// Both are verified by SHA-256 so a tampered or truncated file fails the build.
// Runs automatically before `npm run build` (prebuild) and is idempotent.

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM_SRC = path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const WASM_DST = path.join(ROOT, 'public', 'wasm');
const MODEL_DST = path.join(ROOT, 'public', 'models', 'face_landmarker.task');

export const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
export const MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';

const WASM_FILES = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function copyWasm() {
  await mkdir(WASM_DST, { recursive: true });
  for (const name of WASM_FILES) {
    const src = path.join(WASM_SRC, name);
    if (!(await exists(src))) {
      throw new Error(`Missing ${src}. Run "npm ci" first.`);
    }
    await copyFile(src, path.join(WASM_DST, name));
  }
  console.log(`[assets] MediaPipe WASM copied (${WASM_FILES.length} files)`);
}

async function ensureModel() {
  if (await exists(MODEL_DST)) {
    if (sha256(await readFile(MODEL_DST)) === MODEL_SHA256) {
      console.log('[assets] face_landmarker.task present and verified');
      return;
    }
    console.warn('[assets] face_landmarker.task checksum mismatch, downloading again');
  }
  await mkdir(path.dirname(MODEL_DST), { recursive: true });
  console.log(`[assets] Downloading ${MODEL_URL}`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`Model download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const digest = sha256(buf);
  if (digest !== MODEL_SHA256) {
    throw new Error(`Model checksum mismatch: expected ${MODEL_SHA256}, got ${digest}`);
  }
  const tmp = `${MODEL_DST}.part`;
  await writeFile(tmp, buf);
  await rename(tmp, MODEL_DST);
  console.log(`[assets] face_landmarker.task saved (${(buf.length / 1e6).toFixed(1)} MB, sha256 verified)`);
}

try {
  await copyWasm();
  await ensureModel();
} catch (err) {
  console.error(`[assets] ${err.message}`);
  process.exit(1);
}
