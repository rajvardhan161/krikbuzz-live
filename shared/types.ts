// Types shared by the server and the browser.

export interface Team {
  name: string;
  short: string;
  players: string[]; // batting order; the last five are the bowlers
}

export interface MatchInfo {
  id: string;
  title: string;
  venue: string;
  overs: number;
  status: 'live' | 'upcoming' | 'paused' | 'finished';
  teams: [Team, Team];
}

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped';
export type CommentarySource = 'ai-live' | 'ai-phrase' | 'template';

export interface Ball {
  type: 'ball';
  seq: number; // increases by exactly 1 per ball within a match, forever
  matchId: string;
  game: number; // the demo match loops; each loop is a new game
  innings: number; // 1 or 2
  over: number; // 1-based: the first over is over 1
  ball: number; // legal ball number this delivery is (or was trying to be), 1-6
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  runs: number; // everything this delivery added to the total
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  playerOut: string | null;
  fielder: string | null;
  shot: string | null;
  region: string | null;
  score: { runs: number; wickets: number; overs: string; runRate: number };
  commentary: string;
  commentarySource: CommentarySource;
  ts: number; // server clock, ms, when the ball was bowled
}

export interface Batter { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean; howOut: string | null }
export interface Bowler { name: string; balls: number; runs: number; wickets: number }
export interface OverSummary { over: number; runs: number; wickets: number; complete: boolean }

export interface Innings {
  number: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wide: number; noball: number; bye: number; legbye: number };
  batters: Batter[];
  bowlers: Bowler[];
  overs: OverSummary[];
  fallOfWickets: { wicket: number; score: number; overs: string; player: string }[];
  striker: string; // who faces the NEXT ball
  nonStriker: string;
  target: number | null;
  closed: boolean;
}

export interface MatchState {
  matchId: string;
  seq: number;
  game: number;
  innings: Innings[];
  freeHit: boolean; // is the next ball a free hit?
  result: string | null;
}

export type Bucket = '0-5' | '6-10' | '11+';
export interface OverRef { game: number; innings: number; over: number }

export interface LeaderboardRow { rank: number; userId: number; name: string; points: number; predictions: number; correct: number }
export interface ChatMessage { id: number; userId: number; name: string; text: string; createdAt: string }
export interface InningsSummary { game: number; innings: number; headline: string; highlights: string[]; source: 'ai' | 'template' }
export interface User { id: number; email: string; name: string; role: 'fan' | 'admin' }

// Everything the server can push over the WebSocket.
export type LiveMessage =
  | Ball
  | { type: 'hello'; matchId: string; headSeq: number; oldestSeq: number; status: MatchInfo['status'] }
  | { type: 'commentary'; ballSeq: number; text: string; source: CommentarySource }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'over'; game: number; innings: number; over: number; runs: number; bucket: Bucket }
  | { type: 'leaderboard'; leaderboard: LeaderboardRow[] }
  | { type: 'summary'; summary: InningsSummary }
  | { type: 'status'; status: MatchInfo['status'] }
  | { type: 'presence'; fans: number };
