import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { MatchInfo } from '../../shared/types.ts';
import { api, loadSession, saveSession, type Session } from './api.ts';
import { AuthDialog } from './AuthDialog.tsx';
import { Ask } from './Ask.tsx';
import { Chat } from './Chat.tsx';
import { Feed } from './Feed.tsx';
import { Predict } from './Predict.tsx';
import { Scoreboard } from './Scoreboard.tsx';
import { Scorecard } from './Scorecard.tsx';
import { Tabs } from './Tabs.tsx';
import { useMatch } from './useMatch.ts';
import { WicketAlerts } from './WicketAlerts.tsx';

type TabId = 'live' | 'card' | 'predict' | 'chat' | 'ask';
const LABELS: Record<TabId, string> = { live: 'Live', card: 'Scorecard', predict: 'Predict', chat: 'Chat', ask: 'Ask' };

function useWide() {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 960px)').matches);
  useEffect(() => {
    const query = matchMedia('(min-width: 960px)');
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

export function App() {
  const [matchId, setMatchId] = useState(() => new URLSearchParams(location.search).get('match') || 'demo');
  const [matches, setMatches] = useState<MatchInfo[]>([]);
  const [session, setSession] = useState<Session | null>(loadSession);
  const [authOpen, setAuthOpen] = useState(false);
  const [tab, setTab] = useState<TabId>('live');
  const [sideTab, setSideTab] = useState<TabId>('predict');
  const wide = useWide();
  const { view, retry } = useMatch(matchId);

  const signIn = useCallback((next: Session | null) => { saveSession(next); setSession(next); setAuthOpen(false); }, []);
  const askToSignIn = useCallback(() => setAuthOpen(true), []);

  useEffect(() => { api<{ matches: MatchInfo[] }>('GET', '/matches').then((r) => setMatches(r.matches), () => {}); }, []);
  useEffect(() => {
    const expired = () => { signIn(null); setAuthOpen(true); };
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, [signIn]);

  const choose = (id: string) => {
    setMatchId(id);
    history.replaceState(null, '', id === 'demo' ? '/' : `/?match=${encodeURIComponent(id)}`);
  };

  const panels: Record<TabId, ReactNode> = {
    live: <Feed view={view} />,
    card: <Scorecard view={view} />,
    predict: <Predict view={view} session={session} onSignIn={askToSignIn} />,
    chat: <Chat view={view} session={session} onSignIn={askToSignIn} />,
    ask: <Ask matchId={matchId} />,
  };
  const group = (ids: TabId[], current: TabId, select: (id: TabId) => void, label: string) => (
    <Tabs label={label} tabs={ids.map((id) => ({ id, label: LABELS[id] }))} current={current} onSelect={select}>{panels[current]}</Tabs>
  );

  return (
    <>
      <header className="topbar">
        <h1 className="brand">Krikbuzz <span>Live</span></h1>
        <div className="topbar-actions">
          <WicketAlerts matchId={matchId} />
          {session
            ? <button className="quiet" onClick={() => signIn(null)} title={`Signed in as ${session.user.name}`}>Log out</button>
            : <button className="quiet" onClick={askToSignIn}>Log in</button>}
        </div>
      </header>

      {matches.length > 1 && (
        <nav className="matches" aria-label="Matches">
          {matches.map((m) => (
            <button key={m.id} aria-current={m.id === matchId ? 'page' : undefined} onClick={() => choose(m.id)}>
              {m.teams[0].short} v {m.teams[1].short} <small>{(m.id === view.match?.id ? view.match : m).status}</small>
            </button>
          ))}
        </nav>
      )}

      {view.connection === 'failed' ? (
        <main className="notice"><h2>Match not found</h2><p>{view.error}</p><button onClick={() => choose('demo')}>Go to the live match</button></main>
      ) : !view.state && view.connection === 'reconnecting' ? (
        <main className="notice" role="alert"><h2>Can't reach the ground</h2><p>We could not load the match. We will keep trying.</p><button onClick={retry}>Try now</button></main>
      ) : (
        <main>
          <Scoreboard view={view} onRetry={retry} isAdmin={session?.user.role === 'admin'} />
          <div className="columns">
            {wide ? (
              <>
                {group(['live', 'card'], tab === 'card' ? 'card' : 'live', setTab, 'Match')}
                {group(['predict', 'chat', 'ask'], sideTab, setSideTab, 'Join in')}
              </>
            ) : group(['live', 'card', 'predict', 'chat', 'ask'], tab, setTab, 'Match centre')}
          </div>
        </main>
      )}
      <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} onSignedIn={signIn} />
    </>
  );
}
