import { useState } from 'react';
import { currentInnings, oversText, runRate } from '../../shared/cricket.ts';
import { api } from './api.ts';
import { BallMark, describeBall } from './BallMark.tsx';
import type { MatchView } from './useMatch.ts';

export function Scoreboard({ view, onRetry, isAdmin }: { view: MatchView; onRetry: () => void; isAdmin: boolean }) {
  const { match, state, balls } = view;
  if (!match || !state) return <section className="board skeleton" aria-busy="true" aria-label="Loading the score"><i /><i /><i /></section>;

  const last = balls.at(-1);
  // Between innings, keep showing the innings of the last ball until the next one is bowled.
  const inn = last && last.game === state.game ? state.innings[last.innings - 1] : currentInnings(state);
  const thisOver = last ? balls.filter((b) => b.game === last.game && b.innings === last.innings && b.over === last.over) : [];
  const overRuns = thisOver.reduce((n, b) => n + b.runs, 0);
  const started = state.seq > 0;
  const batting = inn.batters.filter((b) => !b.out);
  const bowler = inn.bowlers.find((b) => b.name === last?.bowler);
  const first = inn.number === 2 ? state.innings[0] : null;
  const need = inn.target === null ? 0 : inn.target - inn.runs;
  const ballsLeft = match.overs * 6 - inn.legalBalls;
  const important = last && (last.isWicket || last.batRuns >= 4) ? last : null;

  return (
    <section className="board" aria-label="Scoreboard">
      <ConnectionNote view={view} onRetry={onRetry} />
      <div className="board-main">
        <div>
          <p className="batting-team">{inn.battingTeam}</p>
          <p className="total">
            <span key={inn.runs} className="tick">{inn.runs}</span><span className="slash">/</span>{inn.wickets}
            <span className="overs"> <b>{oversText(inn.legalBalls)}</b> of {match.overs} overs</span>
          </p>
        </div>
        <dl className="rates">
          <div><dt>Run rate</dt><dd>{runRate(inn.runs, inn.legalBalls).toFixed(2)}</dd></div>
          {inn.target !== null && !state.result && <div><dt>Required</dt><dd>{runRate(need, ballsLeft).toFixed(2)}</dd></div>}
          {first && <div><dt>{match.teams.find((t) => t.name === first.battingTeam)!.short}</dt><dd>{first.runs}/{first.wickets}</dd></div>}
        </dl>
      </div>

      <p className="situation">
        {!started ? (match.status === 'live' ? 'The first ball is on its way.' : 'This match has not started yet.')
          : state.result ? `${state.result}.`
            : inn.closed ? `Innings over. The target is ${inn.runs + 1}.`
              : inn.target !== null ? `${need} needed from ${ballsLeft} balls`
                : state.freeHit ? 'Free hit' : `v ${inn.bowlingTeam}, ${match.venue}`}
      </p>

      {started && (
        <>
          <div className="this-over" aria-label={`Over ${last!.over}`}>
            <span className="label">Over {last!.over}</span>
            <span className="marks">{thisOver.map((b) => <BallMark key={b.seq} ball={b} />)}</span>
            <span className="label">{overRuns} run{overRuns === 1 ? '' : 's'}</span>
          </div>
          <div className="crease">
            {batting.map((b) => (
              <p key={b.name}><span>{b.name}{b.name === inn.striker && <em title="On strike" aria-label="on strike"> *</em>}</span><b>{b.runs}</b> <small>({b.balls})</small></p>
            ))}
            {bowler && <p className="bowling"><span>{bowler.name}</span><b>{bowler.wickets}/{bowler.runs}</b> <small>({oversText(bowler.balls)})</small></p>}
          </div>
        </>
      )}
      {isAdmin && match.id !== 'demo' && <AdminControl matchId={match.id} running={match.status === 'live'} />}
      {/* Every ball would be too much for a screen reader, so only wickets and boundaries are announced. */}
      <p className="sr-only" aria-live="polite">{important ? `${describeBall(important)}. ${important.battingTeam} ${important.score.runs} for ${important.score.wickets}.` : ''}</p>
    </section>
  );
}

function ConnectionNote({ view, onRetry }: { view: MatchView; onRetry: () => void }) {
  if (view.connection === 'live') {
    return <p className="connection"><i className={view.match?.status === 'live' ? 'dot on' : 'dot'} />{view.match?.status === 'live' ? 'Live' : 'Connected'}{view.fans > 0 && `, ${view.fans} watching`}</p>;
  }
  if (view.connection === 'loading') return <p className="connection"><i className="dot" />Connecting</p>;
  const at = view.balls.at(-1)?.ts;
  return (
    <p className="connection off" role="status"><i className="dot" />
      Offline.{at ? ` Score as of ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''} Missed balls will load when you are back.
      <button className="link" onClick={onRetry}>Reconnect</button>
    </p>
  );
}

function AdminControl({ matchId, running }: { matchId: string; running: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async () => {
    setBusy(true); setError('');
    try { await api('POST', `/matches/${matchId}/simulate`, { action: running ? 'stop' : 'start' }); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  return <p className="admin"><button onClick={act} disabled={busy}>{running ? 'Pause match' : 'Start match'}</button>{error && <span role="alert">{error}</span>}</p>;
}
