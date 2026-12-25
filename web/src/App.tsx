import { LogIn, LogOut, MessageCircle, CircleQuestionMark, Radio, Table2, Target, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { currentInnings, oversText } from '../../shared/cricket.ts';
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
import { shortName, teamStyle } from './teams.ts';
import { useMatch, type MatchView } from './useMatch.ts';
import { WicketAlerts } from './WicketAlerts.tsx';

type TabId = 'live' | 'card' | 'predict' | 'chat' | 'ask';
const TABS: Record<TabId, { label: string; Icon: LucideIcon }> = {
  live: { label: 'Live', Icon: Radio }, card: { label: 'Scorecard', Icon: Table2 }, predict: { label: 'Predict', Icon: Target },
  chat: { label: 'Chat', Icon: MessageCircle }, ask: { label: 'Ask', Icon: CircleQuestionMark },
};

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
    <Tabs label={label} tabs={ids.map((id) => ({ id, ...TABS[id] }))} current={current} onSelect={select}>{panels[current]}</Tabs>
  );

  return (
    <>
      <header className="topbar">
        <h1 className="brand">Krikbuzz <span>Live</span></h1>
        <MiniScore view={view} />
        <div className="topbar-actions">
          <WicketAlerts matchId={matchId} />
          {session
            ? <button className="icon" onClick={() => signIn(null)} aria-label={`Log out ${session.user.name}`} title={`Log out ${session.user.name}`}><LogOut aria-hidden="true" size={22} /></button>
            : <button className="login" onClick={askToSignIn}><LogIn aria-hidden="true" size={20} />Log in</button>}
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

/** The score, shown in the top bar once the scoreboard has scrolled out of view. */
function MiniScore({ view: { match, state, balls } }: { view: MatchView }) {
  const [show, setShow] = useState(false);
  const ready = !!state;
  useEffect(() => {
    const board = document.querySelector('.score-block');
    if (!board) return;
    const observer = new IntersectionObserver(([entry]) => setShow(!entry.isIntersecting), { rootMargin: '-60px 0px 0px' });
    observer.observe(board);
    return () => observer.disconnect();
  }, [ready, match?.id]);
  if (!show || !match || !state || state.seq === 0) return null;
  const last = balls.at(-1);
  const inn = last && last.game === state.game ? state.innings[last.innings - 1] : currentInnings(state);
  return <p className="mini" style={teamStyle(match, inn.battingTeam)}>{shortName(match, inn.battingTeam)} <b>{inn.runs}/{inn.wickets}</b> {oversText(inn.legalBalls)}</p>;
}
