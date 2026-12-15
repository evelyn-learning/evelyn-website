'use client';

/**
 * The second recogniser of a language lesson taught in another language (voice/second-hearing.ts): the same
 * microphone frames the main recogniser hears, sent to a second connection set for the taught language alone.
 * It only transcribes. It starts no turn, stops no speech and reports no failure to the lesson: if it cannot
 * connect, the lesson goes on with the one hearing it always had.
 */
import { useCallback, useEffect, useRef } from 'react';
import { SecondHearing } from '@/lib/tutor/voice/second-hearing';

const SAMPLE_RATE = 24000;
const CARTESIA_VERSION = '2026-03-01';
const RETRY_MS = [2000, 6000, 15000];
/** The longest a turn waits for the second hearing of its words. */
export const SECOND_HEARING_WAIT_MS = 350;

export interface UseSecondHearingOptions {
  enabled: boolean;
  /** The language it listens for (base code: 'fr'); null: off. */
  language: string | null;
  onDiagnostic?: (type: string, message: string) => void;
}

export interface SecondHearingHandle {
  /** A microphone frame (24 kHz float32, a view into a reused buffer). */
  push: (frame: Float32Array) => void;
  /** What it heard of the words just delivered, or null: waits a moment (at most `waitMs`) for its own turn to end. */
  takeSoon: (heard: string, waitMs?: number) => Promise<string | null>;
  /** Forget what it has heard so far (the words were not the student's). */
  drop: () => void;
}

export function useSecondHearing({ enabled, language, onDiagnostic }: UseSecondHearingOptions): SecondHearingHandle {
  const wsRef = useRef<WebSocket | null>(null);
  const readyRef = useRef(false);
  const hearingRef = useRef(new SecondHearing());
  const diagRef = useRef(onDiagnostic); diagRef.current = onDiagnostic;
  const on = enabled && !!language;

  useEffect(() => {
    if (!on || !language) return;
    let gone = false; let tries = 0; let timer: ReturnType<typeof setTimeout> | null = null;
    const connect = async () => {
      if (gone) return;
      let token = '';
      try {
        const resp = await fetch('/api/tutor/cartesia-token', { method: 'POST' });
        token = resp.ok ? String((await resp.json())?.token ?? '') : '';
      } catch { /* retried below */ }
      if (gone) return;
      if (!token) { retry('no token'); return; }
      const params = new URLSearchParams({ model: 'ink-preview', encoding: 'pcm_f32le', sample_rate: String(SAMPLE_RATE), cartesia_version: CARTESIA_VERSION, access_token: token });
      params.append('language_hint', language);
      const ws = new WebSocket(`wss://api.cartesia.ai/stt/turns/websocket?${params}`);
      wsRef.current = ws;
      ws.onmessage = (evt) => {
        let d: { type?: string; turn_id?: string; transcript?: unknown };
        try { d = JSON.parse(String(evt.data)); } catch { return; }
        if (d.type === 'connected') { readyRef.current = true; tries = 0; diagRef.current?.('v2_second_hearing', `listening for ${language}`); return; }
        if (d.turn_id && typeof d.transcript === 'string') hearingRef.current.update(d.turn_id, d.transcript, Date.now(), d.type === 'turn.end' || d.type === 'turn.eager_end');
      };
      ws.onclose = () => { if (wsRef.current === ws) { wsRef.current = null; readyRef.current = false; } if (!gone) retry('closed'); };
      ws.onerror = () => { /* onclose follows */ };
    };
    const retry = (why: string) => {
      if (gone) return;
      if (tries >= RETRY_MS.length) { diagRef.current?.('v2_second_hearing', `off for this lesson: ${why}`); return; }
      timer = setTimeout(() => void connect(), RETRY_MS[tries++]);
    };
    void connect();
    return () => {
      gone = true; readyRef.current = false;
      if (timer) clearTimeout(timer);
      const ws = wsRef.current; wsRef.current = null;
      if (ws) { try { ws.onclose = null; ws.close(); } catch { /* already closed */ } }
    };
  }, [on, language]);

  const push = useCallback((frame: Float32Array) => {
    const ws = wsRef.current;
    if (!ws || !readyRef.current || ws.readyState !== WebSocket.OPEN) return;
    try { ws.send(frame.slice().buffer); } catch { /* a send during a reconnect: dropped */ }
  }, []);
  const takeSoon = useCallback(async (heard: string, waitMs: number = SECOND_HEARING_WAIT_MS) => {
    const until = Date.now() + waitMs;
    while (wsRef.current && readyRef.current && !hearingRef.current.settled(Date.now()) && Date.now() < until) await new Promise((r) => setTimeout(r, 40));
    return hearingRef.current.take(heard, Date.now());
  }, []);
  const drop = useCallback(() => hearingRef.current.drop(Date.now()), []);
  return { push, takeSoon, drop };
}
