import type { CSSProperties } from 'react';
import type { MatchInfo } from '../../shared/types.ts';

// The score block takes the batting team's colour, so a glance shows who is batting.
// Every pair has a text contrast of at least 4.5:1.
const COLOURS: Record<string, [background: string, text: string, shade: string]> = {
  MUM: ['#DC2626', '#FFFFFF', 'rgb(0 0 0 / .2)'],
  CHE: ['#FBBF24', '#1A1206', 'rgb(255 255 255 / .32)'],
  DEL: ['#1D4ED8', '#FFFFFF', 'rgb(0 0 0 / .2)'],
  KOL: ['#6D28D9', '#FFFFFF', 'rgb(0 0 0 / .2)'],
};

export function teamStyle(match: MatchInfo, teamName: string): CSSProperties {
  const short = match.teams.find((t) => t.name === teamName)?.short ?? '';
  const [background, text, shade] = COLOURS[short] ?? COLOURS.MUM;
  return { '--team': background, '--on-team': text, '--team-shade': shade } as CSSProperties;
}

export const shortName = (match: MatchInfo, teamName: string) => match.teams.find((t) => t.name === teamName)?.short ?? teamName;
