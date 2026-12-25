// Web Push notifications for wickets.
import * as webpush from 'web-push';
import type { Ball, MatchInfo } from '../shared/types.ts';
import type { Db } from './db.ts';

// Browsers only ever hand out endpoints on these hosts. Anything else could be used to make our
// server send requests to an address of an attacker's choice.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/;

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.test(url.hostname);
  } catch { return false; }
}

export class Push {
  publicKey = '';
  #privateKey = '';
  #db: Db;
  constructor(db: Db) { this.#db = db; }

  /** The key pair is created once and kept in the database, so subscriptions survive a redeploy. */
  async load() {
    const fresh = webpush.generateVAPIDKeys();
    await this.#db.query(`INSERT INTO settings (key, value) VALUES ('vapid', $1::jsonb) ON CONFLICT DO NOTHING`, [JSON.stringify(fresh)]);
    const [row] = await this.#db.query<{ value: typeof fresh }>(`SELECT value FROM settings WHERE key = 'vapid'`);
    this.publicKey = row.value.publicKey;
    this.#privateKey = row.value.privateKey;
  }

  async subscribe(matchId: string, subscription: { endpoint: string }) {
    await this.#db.query(
      `INSERT INTO push_subscriptions (endpoint, match_id, data) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, data = EXCLUDED.data`,
      [subscription.endpoint, matchId, JSON.stringify(subscription)]);
  }

  async unsubscribe(endpoint: string) {
    await this.#db.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
  }

  async wicket(match: MatchInfo, ball: Ball) {
    try {
      const rows = await this.#db.query<{ data: webpush.PushSubscription }>(`SELECT data FROM push_subscriptions WHERE match_id = $1`, [match.id]);
      const payload = JSON.stringify({
        title: `WICKET! ${ball.playerOut} is out (${ball.wicketType})`,
        body: `${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets} in ${ball.score.overs} overs`,
        matchId: match.id,
      });
      const vapidDetails = { subject: 'https://github.com', publicKey: this.publicKey, privateKey: this.#privateKey };
      await Promise.allSettled(rows.map(async ({ data }) => {
        try {
          await webpush.sendNotification(data, payload, { vapidDetails, TTL: 60, timeout: 5000 });
        } catch (error) {
          const gone = [404, 410].includes((error as { statusCode?: number }).statusCode ?? 0);
          if (gone) await this.unsubscribe(data.endpoint); // the browser unsubscribed
        }
      }));
    } catch (error) { console.error('[push]', (error as Error).message); }
  }
}
