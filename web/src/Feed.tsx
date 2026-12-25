import { Fragment } from 'react';
import type { InningsSummary } from '../../shared/types.ts';
import { BallMark } from './BallMark.tsx';
import type { MatchView } from './useMatch.ts';

export function Feed({ view }: { view: MatchView }) {
  if (!view.state) return <div className="rows skeleton" aria-busy="true" aria-label="Loading commentary"><i /><i /><i /><i /></div>;
  if (view.balls.length === 0) return <p className="empty">No balls yet. Commentary starts with the first one.</p>;
  const balls = view.balls.slice(-60).reverse();
  return (
    <ol className="feed">
      {balls.map((ball, i) => {
        const older = balls[i + 1];
        const newer = balls[i - 1];
        const startsInnings = !older || older.innings !== ball.innings || older.game !== ball.game;
        const endsInnings = newer && (newer.innings !== ball.innings || newer.game !== ball.game);
        const summary = (endsInnings || !newer) && view.summaries.find((s) => s.game === ball.game && s.innings === ball.innings);
        const endsOver = newer && (endsInnings || newer.over !== ball.over);
        return (
          <Fragment key={ball.seq}>
            {summary && <li><Summary summary={summary} /></li>}
            {endsOver && !endsInnings && <li className="over-end"><span>End of over {ball.over}</span><b>{ball.score.runs}/{ball.score.wickets}</b></li>}
            <li className={`ball ${ball.isWicket ? 'is-wicket' : ''}`}>
              <span className="ball-no">{ball.over - 1}.{ball.ball}</span>
              <BallMark ball={ball} />
              <p>{ball.commentary}</p>
            </li>
            {startsInnings && older && <li className="over-end start"><span>{ball.battingTeam} start their innings</span></li>}
          </Fragment>
        );
      })}
    </ol>
  );
}

function Summary({ summary }: { summary: InningsSummary }) {
  return (
    <article className="summary">
      <h3>{summary.headline}</h3>
      <ol>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ol>
    </article>
  );
}
