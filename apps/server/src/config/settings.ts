import crypto from 'node:crypto';
import { SettingsPatch, SettingsSchema, type Settings } from '@lanflix/shared';
import type { DB } from '../db/index.js';

/** Internal (never sent to clients) keys kept in the same table. */
export interface InternalSettings {
  adminPasswordHash: string | null;
  cookieSecret: string;
  nvenc: boolean | null;
  gpuName: string | null;
}

export function defaultSettings(defaultCache: string): Settings {
  return {
    serverName: 'LANFlix',
    port: 8080,
    maxConcurrentTranscodes: 2,
    guestMaxQuality: '1080p',
    hwAccel: true,
    cacheDir: defaultCache,
    cacheLimitGB: 20,
    tmdbApiKey: '',
    tmdbLanguage: 'en-US',
    adminLocalOnly: true,
    accentColor: '#e50914',
    autoPublish: false,
    autoScan: true,
    cinemaOpen: true,
    minFileSizeMB: 50,
    generateSprites: true,
  };
}

type Listener = (changed: Partial<Settings>) => void;

export class SettingsStore {
  private cache: Settings;
  private listeners: Listener[] = [];

  constructor(
    private db: DB,
    defaultCache: string,
  ) {
    const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const stored: Record<string, unknown> = {};
    for (const r of rows) {
      try {
        stored[r.key] = JSON.parse(r.value);
      } catch {
        /* ignore corrupt value */
      }
    }
    const merged = { ...defaultSettings(defaultCache), ...stored };
    const parsed = SettingsSchema.safeParse(merged);
    this.cache = parsed.success ? parsed.data : { ...defaultSettings(defaultCache) };
    if (!this.getInternal('cookieSecret')) this.setInternal('cookieSecret', crypto.randomBytes(32).toString('hex'));
  }

  get all(): Settings {
    return { ...this.cache };
  }
  get<K extends keyof Settings>(k: K): Settings[K] {
    return this.cache[k];
  }

  patch(input: unknown): Settings {
    const p = SettingsPatch.parse(input);
    const stmt = this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    this.db.transaction(() => {
      for (const [k, v] of Object.entries(p)) if (v !== undefined) stmt.run(k, JSON.stringify(v));
    })();
    this.cache = { ...this.cache, ...p };
    for (const l of this.listeners) l(p);
    return this.all;
  }

  onChange(l: Listener) {
    this.listeners.push(l);
  }

  getInternal<K extends keyof InternalSettings>(k: K): InternalSettings[K] | null {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(`_${k}`) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as InternalSettings[K]) : null;
  }
  setInternal<K extends keyof InternalSettings>(k: K, v: InternalSettings[K]) {
    this.db
      .prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(`_${k}`, JSON.stringify(v));
  }

  get setupDone(): boolean {
    return !!this.getInternal('adminPasswordHash');
  }
}
