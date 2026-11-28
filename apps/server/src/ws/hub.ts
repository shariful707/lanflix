import type { WebSocket } from 'ws';

export type HubEvent =
  | { type: 'scan'; data: ScanProgress }
  | { type: 'streams'; data: unknown }
  | { type: 'stats'; data: unknown }
  | { type: 'movies-changed'; data: { ids?: number[] } }
  | { type: 'job'; data: { kind: string; movieId: number; status: string; progress?: number } };

export interface ScanProgress {
  libraryId: number;
  path: string;
  status: 'running' | 'done' | 'error';
  found: number;
  processed: number;
  added: number;
  updated: number;
  missing: number;
  current?: string;
  error?: string;
}

/** Fan-out of admin events to connected admin websocket clients. */
export class Hub {
  private clients = new Set<WebSocket>();
  private lastScan = new Map<number, ScanProgress>();

  add(ws: WebSocket) {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
    for (const s of this.lastScan.values()) this.sendTo(ws, { type: 'scan', data: s });
  }
  get size() {
    return this.clients.size;
  }
  emit(ev: HubEvent) {
    if (ev.type === 'scan') this.lastScan.set(ev.data.libraryId, ev.data);
    const msg = JSON.stringify(ev);
    for (const c of this.clients) {
      try {
        if (c.readyState === 1) c.send(msg);
      } catch {
        /* ignore */
      }
    }
  }
  scanStates() {
    return [...this.lastScan.values()];
  }
  private sendTo(ws: WebSocket, ev: HubEvent) {
    try {
      ws.send(JSON.stringify(ev));
    } catch {
      /* ignore */
    }
  }
  closeAll() {
    for (const c of this.clients) {
      try {
        c.close();
      } catch {
        /* ignore */
      }
    }
  }
}
