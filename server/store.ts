// Every SQL statement about matches, balls, predictions and chat lives here.
import type { Db } from './db.ts';
import type { Ball, Bucket, ChatMessage, InningsSummary, LeaderboardRow, MatchInfo, OverRef } from '../shared/types.ts';
import { bucketOf, pointsFor } from '../shared/cricket.ts';

export const KEEP_GAMES = 6; // about an hour of the demo match can be replayed

export class Store {
  db: Db;
  constructor(db: Db) { this.db = db; }

  // ---- matches and balls

  async seedMatch(match: MatchInfo) {
    await this.db.query(
      `INSERT INTO matches (id, info, status) VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET info = EXCLUDED.info`,
      [match.id, JSON.stringify(match), match.status]);
  }

  async matches(): Promise<MatchInfo[]> {
    const rows = await this.db.query<{ info: MatchInfo; status: MatchInfo['status'] }>(`SELECT info, status FROM matches ORDER BY id <> 'demo', id`);
    return rows.map((r) => ({ ...r.info, status: r.status }));
  }

  async setStatus(matchId: string, status: MatchInfo['status']) {
    await this.db.query(`UPDATE matches SET status = $2 WHERE id = $1`, [matchId, status]);
  }

  /**
   * Save a ball and move the match head in ONE statement. The `head_seq = seq - 1` condition means
   * a sequence number can never be skipped or used twice, even if two servers try to bowl at once.
   * Returns false if somebody else already bowled this ball.
   */
  async insertBall(ball: Ball): Promise<boolean> {
    const rows = await this.db.query(
      `WITH head AS (
         UPDATE matches SET head_seq = $2::int, game = $3::int, innings = $4::int, over_no = $5::int
         WHERE id = $1 AND head_seq = $2::int - 1 RETURNING id
       )
       INSERT INTO balls (match_id, seq, game, innings, over_no, runs, data)
       SELECT id, $2::int, $3::int, $4::int, $5::int, $6::int, $7::jsonb FROM head RETURNING seq`,
      [ball.matchId, ball.seq, ball.game, ball.innings, ball.over, ball.runs, JSON.stringify(ball)]);
    return rows.length === 1;
  }

  async ballsAfter(matchId: string, seq: number): Promise<Ball[]> {
    const rows = await this.db.query<{ data: Ball }>(`SELECT data FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq`, [matchId, seq]);
    return rows.map((r) => r.data);
  }

  async setCommentary(matchId: string, seq: number, text: string, source: string) {
    await this.db.query(`UPDATE balls SET data = data || $3::jsonb WHERE match_id = $1 AND seq = $2`,
      [matchId, seq, JSON.stringify({ commentary: text, commentarySource: source })]);
  }

  async pruneBalls(matchId: string, currentGame: number) {
    await this.db.query(`DELETE FROM balls WHERE match_id = $1 AND game <= $2`, [matchId, currentGame - KEEP_GAMES]);
  }

  // ---- predictions

  /**
   * The lock is decided by the database, not by a clock. FOR SHARE makes this wait for a ball that
   * is being inserted right now, then re-checks the condition against the new match position.
   */
  async predict(matchId: string, userId: number, over: OverRef, bucket: Bucket): Promise<'ok' | 'locked' | 'duplicate'> {
    const rows = await this.db.query<{ open: boolean; saved: boolean }>(
      `WITH open AS (
         SELECT id FROM matches WHERE id = $1 AND (game, innings, over_no) < ($3::int, $4::int, $5::int) FOR SHARE
       ), saved AS (
         INSERT INTO predictions (match_id, user_id, game, innings, over_no, bucket)
         SELECT id, $2::int, $3::int, $4::int, $5::int, $6 FROM open
         ON CONFLICT DO NOTHING RETURNING id
       )
       SELECT EXISTS (SELECT 1 FROM open) AS open, EXISTS (SELECT 1 FROM saved) AS saved`,
      [matchId, userId, over.game, over.innings, over.over, bucket]);
    return !rows[0].open ? 'locked' : rows[0].saved ? 'ok' : 'duplicate';
  }

  /** Score one finished over. Only touches unscored rows, so running it twice is harmless. */
  async settleOver(matchId: string, o: OverRef): Promise<number> {
    const [{ runs }] = await this.db.query<{ runs: number }>(
      `SELECT COALESCE(SUM(runs), 0)::int AS runs FROM balls WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4`,
      [matchId, o.game, o.innings, o.over]);
    const actual = bucketOf(runs);
    await this.db.query(
      `UPDATE predictions SET points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
       WHERE match_id = $1 AND game = $2 AND innings = $3 AND over_no = $4 AND points IS NULL`,
      [matchId, o.game, o.innings, o.over, pointsFor('0-5', actual), pointsFor('6-10', actual), pointsFor('11+', actual)]);
    return runs;
  }

  /** Overs that have predictions waiting and have at least one ball stored. Used to recover after a crash. */
  async unsettledOvers(matchId: string): Promise<OverRef[]> {
    return this.db.query<{ game: number; innings: number; over: number }>(
      `SELECT DISTINCT p.game, p.innings, p.over_no AS over FROM predictions p
       WHERE p.match_id = $1 AND p.points IS NULL AND EXISTS (
         SELECT 1 FROM balls b WHERE b.match_id = p.match_id AND b.game = p.game AND b.innings = p.innings AND b.over_no = p.over_no)`,
      [matchId]);
  }

  async leaderboard(matchId: string, limit = 50): Promise<LeaderboardRow[]> {
    return this.db.query<LeaderboardRow>(
      `SELECT RANK() OVER (ORDER BY COALESCE(SUM(p.points), 0) DESC)::int AS rank,
              u.id AS "userId", u.name, COALESCE(SUM(p.points), 0)::int AS points,
              COUNT(*)::int AS predictions, (COUNT(*) FILTER (WHERE p.points = 10))::int AS correct
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1 GROUP BY u.id, u.name
       ORDER BY points DESC, correct DESC, u.id LIMIT $2`, [matchId, limit]);
  }

  async myPredictions(matchId: string, userId: number) {
    return this.db.query(
      `SELECT game, innings, over_no AS over, bucket, points FROM predictions
       WHERE match_id = $1 AND user_id = $2 ORDER BY game DESC, innings DESC, over_no DESC LIMIT 20`, [matchId, userId]);
  }

  // ---- chat and summaries

  async addChat(matchId: string, user: { id: number; name: string }, text: string): Promise<ChatMessage> {
    const [row] = await this.db.query<{ id: number; createdAt: Date }>(
      `INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at AS "createdAt"`,
      [matchId, user.id, text]);
    return { id: row.id, userId: user.id, name: user.name, text, createdAt: new Date(row.createdAt).toISOString() };
  }

  async recentChat(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const rows = await this.db.query<ChatMessage>(
      `SELECT c.id, c.user_id AS "userId", u.name, c.text, c.created_at AS "createdAt"
       FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2`, [matchId, limit]);
    return rows.reverse();
  }

  async saveSummary(matchId: string, s: InningsSummary) {
    await this.db.query(
      `INSERT INTO summaries (match_id, game, innings, data) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (match_id, game, innings) DO UPDATE SET data = EXCLUDED.data`,
      [matchId, s.game, s.innings, JSON.stringify(s)]);
  }

  async latestSummaries(matchId: string): Promise<InningsSummary[]> {
    const rows = await this.db.query<{ data: InningsSummary }>(
      `SELECT data FROM summaries WHERE match_id = $1 ORDER BY game DESC, innings DESC LIMIT 2`, [matchId]);
    return rows.map((r) => r.data);
  }

  // ---- leases

  /** Take or renew a lease. Only one holder can have it until it expires. */
  async acquireLease(name: string, holder: string, seconds: number): Promise<boolean> {
    const rows = await this.db.query(
      `INSERT INTO leases VALUES ($1, $2, now() + make_interval(secs => $3::int))
       ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
       WHERE leases.holder = EXCLUDED.holder OR leases.expires_at < now() RETURNING name`, [name, holder, seconds]);
    return rows.length === 1;
  }

  async releaseLeases(holder: string) {
    await this.db.query(`DELETE FROM leases WHERE holder = $1`, [holder]);
  }
}
