#!/usr/bin/env node
// Packs dist/ into releases/qoldau-chrome-extension-v<version>.zip for
// "Load unpacked" users and Chrome Web Store uploads. Requires the `zip` CLI.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const { version } = JSON.parse(readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
const outDir = path.join(ROOT, 'releases');
const out = path.join(outDir, `qoldau-chrome-extension-v${version}.zip`);

mkdirSync(outDir, { recursive: true });
rmSync(out, { force: true });
execFileSync('zip', ['-r', '-q', '-X', out, '.'], { cwd: DIST, stdio: 'inherit' });
console.log(`[package] ${path.relative(ROOT, out)}`);
