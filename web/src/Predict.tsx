import { useCallback, useEffect, useState } from 'react';
import { BUCKETS, openOvers } from '../../shared/cricket.ts';
import type { Bucket } from '../../shared/types.ts';
import { api, type Session } from './api.ts';
import type { MatchView } from './useMatch.ts';

interface MyPrediction { game: number; innings: number; over: number; bucket: Bucket; points: number | null }
type Props = { view: MatchView; session: Session | null; onSignIn: () => void };

export function Predict({ view, session, onSignIn }: Props) {
  const { match, state, leaderboard, lastOver } = view;
  const [mine, setMine] = useState<MyPrediction[]>([]);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const matchId = match?.id;

  const refresh = useCallback(() => {
    if (!session || !matchId) return setMine([]);
    api<{ predictions: MyPrediction[] }>('GET', `/matches/${matchId}/predictions`).then((r) => setMine(r.predictions), () => {});
  }, [session, matchId]);
  useEffect(refresh, [refresh, lastOver]); // an over just ended: fetch the new points

  if (!match || !state) return <div className="rows skeleton" aria-busy="true" aria-label="Loading predictions"><i /><i /></div>;

  const [next] = openOvers(match, state, 1);
  const same = (p: { game: number; innings: number; over: number }) => p.game === next.game && p.innings === next.innings && p.over === next.over;
  const chosen = mine.find(same);
  const live = match.status === 'live' && view.connection === 'live';

  const predict = async (bucket: Bucket) => {
    if (!session) return onSignIn();
    setBusy(bucket); setError('');
    try {
      await api('POST', `/matches/${match.id}/predictions`, { innings: next.innings, over: next.over, bucket });
      setMine((list) => [{ ...next, bucket, points: null }, ...list]);
    } catch (e) { setError((e as Error).message); refresh(); }
    setBusy(null);
  };

  const isPast = (p: MyPrediction) => p.points === null && (p.game < next.game || (p.game === next.game && p.innings < next.innings));
  return (
    <>
      <section className="predict">
        <h2>How many runs in over {next.over}?</h2>
        <p className="hint">{!live ? 'Predictions open when the match is live.' : chosen ? 'Locked in. Points arrive when the over ends.' : 'Pick before its first ball. 10 points for the right range, 3 for the one next to it.'}</p>
        <div className="buckets">
          {BUCKETS.map((bucket) => (
            <button key={bucket} disabled={!live || !!chosen || busy !== null} aria-pressed={chosen?.bucket === bucket} onClick={() => predict(bucket)}>
              <b>{bucket}</b> runs
            </button>
          ))}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {!session && <p className="hint"><button className="link" onClick={onSignIn}>Log in</button> to play.</p>}
        {lastOver && <p className="hint">Over {lastOver.over} went for {lastOver.runs}, in the {lastOver.bucket} range.</p>}
      </section>

      {session && mine.length > 0 && (
        <section>
          <h3>Your calls</h3>
          <ul className="calls">
            {mine.slice(0, 6).map((p) => (
              <li key={`${p.game}-${p.innings}-${p.over}`}><span>Innings {p.innings}, over {p.over}</span><span>{p.bucket}</span>
                <b>{p.points !== null ? `+${p.points}` : isPast(p) ? 'Not bowled' : 'Waiting'}</b></li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3>Leaderboard</h3>
        {leaderboard === null ? <div className="rows skeleton" aria-busy="true"><i /><i /></div>
          : leaderboard.length === 0 ? <p className="empty">Nobody is on the board yet. Make the first call.</p>
            : (
              <table className="leaders">
                <thead><tr><th scope="col">#</th><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Points</th></tr></thead>
                <tbody>{leaderboard.slice(0, 20).map((r) => (
                  <tr key={r.userId} className={r.userId === session?.user.id ? 'me' : ''}><td>{r.rank}</td><th scope="row">{r.name}{r.userId === session?.user.id && ' (you)'}</th><td>{r.correct}/{r.predictions}</td><td><b>{r.points}</b></td></tr>
                ))}</tbody>
              </table>
            )}
      </section>
    </>
  );
}
