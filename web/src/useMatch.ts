// Live match state in the browser. It starts from a snapshot, then applies balls from the WebSocket with
// the same scoring engine the server uses. `state.seq` says exactly how far we have got.
import { useEffect, useReducer, useRef } from 'react';
import { applyBall } from '../../shared/cricket.ts';
import type { Ball, ChatMessage, InningsSummary, LeaderboardRow, LiveMessage, MatchInfo, MatchState } from '../../shared/types.ts';
import { api, ApiError } from './api.ts';

interface Snapshot { match: MatchInfo; state: MatchState; recentBalls: Ball[]; summaries: InningsSummary[]; fans: number }
export interface OverResult { game: number; innings: number; over: number; runs: number; bucket: string }
export interface MatchView {
  match: MatchInfo | null;
  state: MatchState | null;
  balls: Ball[];
  summaries: InningsSummary[];
  chat: ChatMessage[] | null; // null: still loading
  leaderboard: LeaderboardRow[] | null;
  lastOver: OverResult | null;
  fans: number;
  connection: 'loading' | 'live' | 'reconnecting' | 'failed';
  error: string | null;
}

type Action =
  | { type: 'reset' }
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'chat-history'; messages: ChatMessage[] }
  | { type: 'leaderboard'; leaderboard: LeaderboardRow[] }
  | { type: 'connection'; connection: MatchView['connection']; error?: string }
  | { type: 'messages'; messages: LiveMessage[] };

const EMPTY: MatchView = { match: null, state: null, balls: [], summaries: [], chat: null, leaderboard: null, lastOver: null, fans: 0, connection: 'loading', error: null };

function mergeChat(a: ChatMessage[], b: ChatMessage[]) {
  return [...new Map([...a, ...b].map((m) => [m.id, m])).values()].sort((x, y) => x.id - y.id).slice(-100);
}

function applyMessage(view: MatchView, message: LiveMessage): MatchView {
  switch (message.type) {
    case 'ball':
      if (!view.match || !view.state || message.seq !== view.state.seq + 1) return view;
      return { ...view, state: applyBall(view.match, view.state, message), balls: [...view.balls, message].slice(-120) };
    case 'commentary':
      return { ...view, balls: view.balls.map((b) => (b.seq === message.ballSeq ? { ...b, commentary: message.text, commentarySource: message.source } : b)) };
    case 'chat': return { ...view, chat: mergeChat(view.chat ?? [], [message.message]) };
    case 'leaderboard': return { ...view, leaderboard: message.leaderboard };
    case 'over': return { ...view, lastOver: message };
    case 'summary': return { ...view, summaries: [message.summary, ...view.summaries].slice(0, 2) };
    case 'status': return view.match ? { ...view, match: { ...view.match, status: message.status } } : view;
    case 'presence': return { ...view, fans: message.fans };
    default: return view;
  }
}

function reducer(view: MatchView, action: Action): MatchView {
  switch (action.type) {
    case 'reset': return EMPTY;
    case 'snapshot': {
      const { match, state, recentBalls, summaries, fans } = action.snapshot;
      return { ...view, match, state, balls: recentBalls, summaries, fans, error: null };
    }
    case 'chat-history': return { ...view, chat: mergeChat(view.chat ?? [], action.messages) };
    case 'leaderboard': return { ...view, leaderboard: action.leaderboard };
    case 'connection': return { ...view, connection: action.connection, error: action.error ?? null };
    case 'messages': return action.messages.reduce(applyMessage, view);
  }
}

const savedKey = (id: string) => `krikbuzz.match.${id}`;

export function useMatch(matchId: string) {
  const [view, dispatch] = useReducer(reducer, EMPTY);

  // Save the scorecard after each ball, so it can be read with no network at all.
  useEffect(() => {
    if (!view.match || !view.state) return;
    const snapshot: Snapshot = { match: view.match, state: view.state, recentBalls: view.balls.slice(-30), summaries: view.summaries, fans: 0 };
    try { localStorage.setItem(savedKey(view.match.id), JSON.stringify(snapshot)); } catch { /* storage is full or blocked */ }
  }, [view.state, view.match]);

  const retry = useRef(() => {});
  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let seq = -1; // last ball we have; -1 means no snapshot yet
    let attempts = 0;
    let lastHeard = Date.now();
    let reconnectTimer = 0;
    let inbox: LiveMessage[] = [];
    let inboxTimer = 0;
    dispatch({ type: 'reset' });

    const useSnapshot = (snapshot: Snapshot) => { seq = snapshot.state.seq; dispatch({ type: 'snapshot', snapshot }); };

    // A long replay arrives as hundreds of messages. Drawing them in groups keeps the page smooth.
    const flush = () => { inboxTimer = 0; const messages = inbox; inbox = []; dispatch({ type: 'messages', messages }); };

    async function connect() {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = 0;
      try {
        if (seq < 0) {
          const snapshot = await api<Snapshot>('GET', `/matches/${matchId}`);
          if (stopped) return;
          useSnapshot(snapshot);
          void loadSideData();
        }
        open();
      } catch (error) {
        if (stopped) return;
        if (error instanceof ApiError && error.code === 'NO_SUCH_MATCH') return dispatch({ type: 'connection', connection: 'failed', error: error.message });
        scheduleReconnect();
      }
    }

    async function loadSideData() {
      const [chat, board] = await Promise.allSettled([
        api<{ messages: ChatMessage[] }>('GET', `/matches/${matchId}/chat`),
        api<{ leaderboard: LeaderboardRow[] }>('GET', `/matches/${matchId}/leaderboard`),
      ]);
      if (stopped) return;
      dispatch({ type: 'chat-history', messages: chat.status === 'fulfilled' ? chat.value.messages : [] });
      dispatch({ type: 'leaderboard', leaderboard: board.status === 'fulfilled' ? board.value.leaderboard : [] });
    }

    function open() {
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${scheme}://${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${seq}`);
      socket = ws;
      ws.onmessage = (event) => {
        if (ws !== socket) return;
        lastHeard = Date.now();
        const message: LiveMessage = JSON.parse(event.data);
        if (message.type === 'hello') {
          if (attempts > 0) void loadSideData(); // chat and points we missed while away
          attempts = 0;
          dispatch({ type: 'connection', connection: 'live' });
          dispatch({ type: 'messages', messages: [{ type: 'status', status: message.status }] });
          // Away for longer than the server keeps balls: start again from a new snapshot.
          if (message.oldestSeq > seq + 1 || message.headSeq < seq) startOver();
          return;
        }
        if (message.type === 'ball') {
          if (message.seq <= seq) return; // already have it
          if (message.seq !== seq + 1) return startOver();
          seq = message.seq;
        }
        inbox.push(message);
        if (!inboxTimer) inboxTimer = window.setTimeout(flush, 30);
      };
      ws.onclose = () => { if (ws === socket && !stopped) scheduleReconnect(); };
    }

    function startOver() {
      dropSocket();
      seq = -1;
      void connect();
    }

    function dropSocket() { const old = socket; socket = null; old?.close(); }

    function scheduleReconnect() {
      if (reconnectTimer) return;
      dropSocket();
      dispatch({ type: 'connection', connection: 'reconnecting' });
      // Wait longer each time, with a random part, so a million phones do not all return in the same second.
      const wait = Math.min(15_000, 500 * 2 ** attempts) * (0.5 + Math.random() / 2);
      attempts += 1;
      reconnectTimer = window.setTimeout(connect, wait);
    }

    function reconnectNow() {
      if (stopped) return;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = 0;
      dropSocket();
      void connect();
    }
    retry.current = reconnectNow;

    // The server says something at least every 5 seconds. Silence means the connection is dead even if
    // the browser has not noticed, which is common on phones.
    const isQuiet = () => Date.now() - lastHeard > 12_000;
    const watchdog = window.setInterval(() => { if (socket && isQuiet()) { lastHeard = Date.now(); scheduleReconnect(); } }, 3000);
    const onVisible = () => { if (document.visibilityState === 'visible' && (reconnectTimer || isQuiet())) reconnectNow(); };
    const onOffline = () => scheduleReconnect();
    window.addEventListener('online', reconnectNow);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);

    // Show the saved scorecard at once. The server snapshot replaces it when it arrives.
    try {
      const saved = JSON.parse(localStorage.getItem(savedKey(matchId)) ?? 'null');
      if (saved?.state && !navigator.onLine) dispatch({ type: 'snapshot', snapshot: saved });
      else if (saved?.state) window.setTimeout(() => { if (!stopped && seq < 0) dispatch({ type: 'snapshot', snapshot: saved }); }, 2500);
    } catch { /* nothing usable saved */ }
    void connect();

    return () => {
      stopped = true;
      dropSocket();
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(inboxTimer);
      window.clearInterval(watchdog);
      window.removeEventListener('online', reconnectNow);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [matchId]);

  return { view, retry: () => retry.current() };
}
