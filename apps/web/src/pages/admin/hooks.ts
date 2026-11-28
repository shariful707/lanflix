import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';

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
export interface StreamInfo {
  id: string;
  movieId: number;
  movieTitle: string;
  profileName: string;
  device: string;
  clientIp: string;
  mode: 'direct' | 'remux' | 'transcode';
  quality: string;
  hw: string | null;
  position: number;
  durationSec: number;
  bitrateKbps: number;
  startedAt: string;
  failed: string | null;
  reasons: string[];
}
export interface SystemStats {
  cpu: number;
  memory: { used: number; total: number };
  gpu: { name: string; utilization: number | null; encoder: number | null; memoryUsedMB: number | null; memoryTotalMB: number | null; temperatureC: number | null } | null;
  cache: { bytes: number; limitBytes: number; disk: { free: number; total: number } | null };
  activeTranscodes: number;
}

interface LiveState {
  connected: boolean;
  scans: Record<number, ScanProgress>;
  streams: StreamInfo[] | null;
  stats: SystemStats | null;
  jobs: Record<string, string>;
}
export const useLive = create<LiveState>()(() => ({ connected: false, scans: {}, streams: null, stats: null, jobs: {} }));

/** One websocket per admin session; feeds the live store and invalidates queries. */
export function useAdminSocket(enabled: boolean) {
  const qc = useQueryClient();
  const retry = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let timer: number | undefined;
    let debounce: number | undefined;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/admin/ws`);
      ws.onopen = () => {
        retry.current = 0;
        useLive.setState({ connected: true });
      };
      ws.onclose = () => {
        useLive.setState({ connected: false });
        if (!closed) timer = window.setTimeout(connect, Math.min(10_000, 1000 * 2 ** retry.current++));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string);
          if (msg.type === 'scan') {
            useLive.setState((s) => ({ scans: { ...s.scans, [msg.data.libraryId]: msg.data } }));
            if (msg.data.status !== 'running') void qc.invalidateQueries({ queryKey: ['admin'] });
          } else if (msg.type === 'streams') useLive.setState({ streams: msg.data });
          else if (msg.type === 'stats') useLive.setState({ stats: msg.data });
          else if (msg.type === 'job') useLive.setState((s) => ({ jobs: { ...s.jobs, [`${msg.data.kind}:${msg.data.movieId}`]: msg.data.status } }));
          if (msg.type === 'movies-changed' || (msg.type === 'job' && msg.data.status !== 'running')) {
            clearTimeout(debounce);
            debounce = window.setTimeout(() => void qc.invalidateQueries({ queryKey: ['admin'] }), 600);
          }
        } catch {
          /* ignore */
        }
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [enabled, qc]);
}
