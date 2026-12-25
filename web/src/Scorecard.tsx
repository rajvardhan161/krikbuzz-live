import { oversText, runRate } from '../../shared/cricket.ts';
import type { Innings, MatchInfo } from '../../shared/types.ts';
import { teamStyle } from './teams.ts';
import type { MatchView } from './useMatch.ts';

export function Scorecard({ view }: { view: MatchView }) {
  if (!view.state || !view.match) return <div className="rows skeleton" aria-busy="true" aria-label="Loading scorecard"><i /><i /><i /></div>;
  if (view.state.seq === 0) return <p className="empty">The scorecard fills in once the match starts.</p>;
  const { match } = view;
  return <>{[...view.state.innings].reverse().map((inn) => <InningsCard key={inn.number} match={match} inn={inn} />)}</>;
}

function InningsCard({ match, inn }: { match: MatchInfo; inn: Innings }) {
  const { wide, noball, bye, legbye } = inn.extras;
  return (
    <article className="card" style={teamStyle(match, inn.battingTeam)}>
      <h3>{inn.battingTeam} <span>{inn.runs}/{inn.wickets} ({oversText(inn.legalBalls)})</span></h3>
      <table>
        <thead><tr><th scope="col">Batter</th><th scope="col"><abbr title="Runs">R</abbr></th><th scope="col"><abbr title="Balls">B</abbr></th><th scope="col"><abbr title="Fours">4s</abbr></th><th scope="col"><abbr title="Sixes">6s</abbr></th></tr></thead>
        <tbody>
          {inn.batters.map((b) => (
            <tr key={b.name}><th scope="row">{b.name}<small>{b.howOut ?? 'not out'}</small></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>
          ))}
          <tr><th scope="row">Extras<small>{wide} wd, {noball} nb, {bye} b, {legbye} lb</small></th><td><b>{wide + noball + bye + legbye}</b></td><td colSpan={3} /></tr>
        </tbody>
      </table>
      {inn.bowlers.length > 0 && (
        <table>
          <thead><tr><th scope="col">{inn.bowlingTeam}</th><th scope="col"><abbr title="Overs">O</abbr></th><th scope="col"><abbr title="Runs">R</abbr></th><th scope="col"><abbr title="Wickets">W</abbr></th><th scope="col"><abbr title="Runs per over">Econ</abbr></th></tr></thead>
          <tbody>{inn.bowlers.map((b) => <tr key={b.name}><th scope="row">{b.name}</th><td>{oversText(b.balls)}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{runRate(b.runs, b.balls).toFixed(1)}</td></tr>)}</tbody>
        </table>
      )}
      {inn.fallOfWickets.length > 0 && <p className="fow"><b>Fall of wickets</b> {inn.fallOfWickets.map((w) => `${w.score}/${w.wicket} (${w.player}, ${w.overs})`).join(', ')}</p>}
    </article>
  );
}
