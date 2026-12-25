// Innings summary. The code picks the three highlights from the scorecard; the AI may only reword
// them, and each sentence is checked against the fact it came from.
import { oversText } from '../../shared/cricket.ts';
import type { InningsSummary, MatchState } from '../../shared/types.ts';
import type { LiveMatch } from '../live.ts';
import { supportedBy } from './grounding.ts';
import type { Llm } from './llm.ts';
import type { Commentator } from './commentary.ts';

export function inningsFacts(state: MatchState, number: number) {
  const inn = state.innings[number - 1];
  const bat = [...inn.batters].sort((a, b) => b.runs - a.runs)[0];
  const bowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = [...inn.overs].sort((a, b) => b.runs - a.runs)[0];
  const result = number === 2 && state.result ? ` ${state.result}.` : '';
  return {
    headline: `${inn.battingTeam} finish on ${inn.runs}/${inn.wickets} in ${oversText(inn.legalBalls)} overs.${result}`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls} balls.`,
      `${bowl.name} was the pick of the bowlers with ${bowl.wickets} for ${bowl.runs}.`,
      `Over ${over.over} was the biggest, worth ${over.runs} runs.`,
    ],
  };
}

export class Summariser {
  #llm: Llm;
  #commentator: Commentator;
  constructor(llm: Llm, commentator: Commentator) { this.#llm = llm; this.#commentator = commentator; }

  async summarise(live: LiveMatch, state: MatchState, number: number): Promise<InningsSummary> {
    const facts = inningsFacts(state, number);
    const base = { game: state.game, innings: number };
    if (!this.#llm.enabled || !live.isWatched() || !this.#commentator.spend()) return { ...base, ...facts, source: 'template' };

    const answer = await this.#llm.json({
      timeoutMs: 12_000, maxTokens: 1000,
      system: 'Reword a cricket innings summary so it reads like a sports reporter wrote it. Keep every name and number exactly as given, and add no new facts. '
        + 'Reply as JSON: {"headline":"...","highlights":["...","...","..."]} with the highlights in the same order, each at most 25 words.',
      user: JSON.stringify(facts),
    });
    const squad = live.match.teams.flatMap((t) => t.players);
    const reworded = Array.isArray(answer?.highlights) ? answer.highlights : [];
    let used = 0;
    const checked = (text: unknown, fact: string) => {
      if (typeof text !== 'string' || text.length > 220 || !supportedBy(text, fact, squad)) return fact;
      used += 1;
      return text;
    };
    return {
      ...base, headline: checked(answer?.headline, facts.headline),
      highlights: facts.highlights.map((fact, i) => checked(reworded[i], fact)),
      source: used > 0 ? 'ai' : 'template',
    };
  }
}
