import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const number = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) ? value : fallback;
};

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  webDir: string;
  controllerKey: string;
  defaultTimeoutMs: number;
}

/**
 * The controller key comes from the environment. Without one, a random key is written to the data
 * directory on first start, so there is never a well-known default guarding the controls.
 */
function loadControllerKey(dataDir: string): string {
  const fromEnv = process.env.CONTROLLER_KEY?.trim();
  if (fromEnv) {
    if (fromEnv.length < 12) throw new Error('CONTROLLER_KEY must be at least 12 characters long');
    return fromEnv;
  }
  const file = join(dataDir, 'controller.key');
  if (!existsSync(file)) {
    writeFileSync(file, `${randomBytes(18).toString('base64url')}\n`, { mode: 0o600 });
    console.log(`No CONTROLLER_KEY set. A new one was written to ${file}`);
  }
  return readFileSync(file, 'utf8').trim();
}

export function loadConfig(): Config {
  const dataDir = resolve(process.env.DATA_DIR ?? 'data');
  mkdirSync(dataDir, { recursive: true });
  return {
    port: number('PORT', 3000),
    host: process.env.HOST ?? '0.0.0.0',
    dataDir,
    webDir: resolve(process.env.WEB_DIR ?? 'dist'),
    controllerKey: loadControllerKey(dataDir),
    defaultTimeoutMs: number('DECISION_TIMEOUT_MS', 60_000),
  };
}
