// The guardrails. AI text reaches fans only if these checks can match it to the facts it was given.
import type { Ball } from '../../shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, century: 100,
};

/** Every number in a text, whether in digits or words. "one" is skipped: it is mostly not a number ("one for the crowd"). */
export function numbersIn(text: string): number[] {
  const digits = (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).map((w) => NUMBER_WORDS[w] ?? NUMBER_WORDS[w.replace(/(es|s)$/, '')]);
  return [...digits, ...words.filter((n) => n !== undefined)];
}

const mentions = (text: string, name: string) =>
  name.split(' ').some((part) => new RegExp(`\\b${part}\\b`, 'i').test(text));

/** True if every number and every player named in `text` also appears in `facts`. */
export function supportedBy(text: string, facts: string, squadNames: string[]): boolean {
  const known = new Set(numbersIn(facts));
  if (numbersIn(text).some((n) => !known.has(n))) return false;
  return !squadNames.some((name) => mentions(text, name) && !mentions(facts, name));
}

// Things a commentator might claim that a single ball can never prove.
const UNPROVABLE = /\b(century|fifty|half-century|hundred|milestone|hat-?trick|record|partnership|career|history|debut|consecutive|in a row|again|another|first|second|third(?! man)|last|final|win|wins|won|target|chase)\b/i;

/** True if a commentary line about one ball says nothing that ball does not show. */
export function commentaryIsGrounded(text: string, ball: Ball, squadNames: string[]): boolean {
  if (text.length < 10 || text.length > 180 || UNPROVABLE.test(text)) return false;
  const facts = `${ball.runs} ${ball.batRuns} ${ball.striker} ${ball.nonStriker} ${ball.bowler} ${ball.fielder ?? ''}`;
  if (!supportedBy(text, facts, squadNames)) return false;
  const says = (pattern: RegExp) => pattern.test(text);
  if (says(/\bsix\b|\bmaximum\b/i) && ball.batRuns !== 6) return false;
  if (says(/\bfour\b|\bboundary\b/i) && ball.batRuns !== 4 && !(ball.batRuns === 6 && !says(/\bfour\b/i))) return false;
  if (says(/\b(wicket|dismissed|departs|caught|stumped|lbw|bowled him|run out|is out|gone)\b/i) && !ball.isWicket) return false;
  if (says(/\bwide\b/i) && ball.extraType !== 'wide') return false;
  if (says(/\bno[- ]ball\b/i) && ball.extraType !== 'noball') return false;
  return true;
}
