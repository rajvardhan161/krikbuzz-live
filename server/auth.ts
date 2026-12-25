import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { User } from '../shared/types.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(password, salt, 32)).toString('hex')}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(hash, await scryptAsync(password, salt, 32));
}

export class Auth {
  #db: Db;
  #secret: string;
  #decoy = hashPassword(randomBytes(16).toString('hex'));
  constructor(db: Db, secret: string) { this.#db = db; this.#secret = secret; }

  /** The role is a server-side argument. Nothing in the request body can set it. */
  async signup(email: string, password: string, name: string, role: User['role'] = 'fan'): Promise<User> {
    const [user] = await this.#db.query<User>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [email.toLowerCase(), name, await hashPassword(password), role]);
    if (!user) throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    return user;
  }

  async login(email: string, password: string): Promise<User> {
    const [row] = await this.#db.query<User & { password_hash: string }>(
      `SELECT id, email, name, role, password_hash FROM users WHERE email = $1`, [email.toLowerCase()]);
    // Unknown emails do the same work and get the same answer, so accounts cannot be discovered.
    const ok = await passwordMatches(password, row?.password_hash ?? (await this.#decoy));
    if (!row || !ok) throw new HttpError(401, 'BAD_LOGIN', 'Email or password is incorrect');
    return { id: row.id, email: row.email, name: row.name, role: row.role };
  }

  tokenFor(user: User) { return jwt.sign({}, this.#secret, { subject: String(user.id), expiresIn: '7d', algorithm: 'HS256' }); }

  async #userFrom(req: Request): Promise<User | null> {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return null;
    let id: number;
    try {
      id = Number((jwt.verify(token, this.#secret, { algorithms: ['HS256'] }) as jwt.JwtPayload).sub);
    } catch { return null; }
    // The role is read from the database on each request, so a demoted admin loses access at once.
    const [user] = await this.#db.query<User>(`SELECT id, email, name, role FROM users WHERE id = $1`, [id]);
    return user ?? null;
  }

  optional = async (req: Request, res: Response, next: NextFunction) => {
    res.locals.user = await this.#userFrom(req);
    next();
  };

  required = async (req: Request, res: Response, next: NextFunction) => {
    res.locals.user = await this.#userFrom(req);
    if (!res.locals.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please log in first');
    next();
  };

  admin = (_req: Request, res: Response, next: NextFunction) => { // always used after `required`
    if (res.locals.user.role !== 'admin') throw new HttpError(403, 'FORBIDDEN', 'Admins only');
    next();
  };

  /** Create or refresh a configured account (the test logins). */
  async ensureUser(email: string, password: string, name: string, role: User['role']) {
    await this.#db.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
      [email.toLowerCase(), name, await hashPassword(password), role]);
  }
}
