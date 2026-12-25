import type { Ball } from '../../shared/types.ts';

/** One delivery, written the way a scorer would write it. */
export function BallMark({ ball }: { ball: Ball }) {
  const short = { wide: 'wd', noball: 'nb', bye: 'b', legbye: 'lb' };
  const text = ball.isWicket ? 'W' : ball.extraType ? `${ball.runs > 1 ? ball.runs : ''}${short[ball.extraType]}` : ball.runs === 0 ? '•' : String(ball.runs);
  const kind = ball.isWicket ? 'wicket' : ball.batRuns === 6 ? 'six' : ball.batRuns === 4 ? 'four' : ball.extraType ? 'extra' : 'plain';
  return <span className={`mark ${kind}`}><span aria-hidden="true">{text}</span><span className="sr-only">{describeBall(ball)}</span></span>;
}

export function describeBall(ball: Ball): string {
  if (ball.isWicket) return `Wicket, ${ball.playerOut} ${ball.wicketType}`;
  const runs = ball.runs === 0 ? 'no run' : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;
  return ball.extraType ? `${{ wide: 'wide', noball: 'no-ball', bye: 'bye', legbye: 'leg bye' }[ball.extraType]}, ${runs}` : runs;
}
