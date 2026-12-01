import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { HttpError } from '../lib/errors';
import { JWT_SECRET } from '../lib/config';

/**
 * Serve cookies as `secure` whenever the public URL is HTTPS, so a session
 * cookie can never travel over plaintext on a real deployment. Local HTTP
 * development is unaffected.
 */
const SECURE_COOKIES = (process.env.PUBLIC_URL || '').startsWith('https://');

export const COOKIE_NAME = 'turboplm_token';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: string;
  avatarUrl: string | null;
  provider: string;
  /**
   * Whether this account can be asked for a password.
   *
   * GET /auth/me answers with this object, and it is the fact the signing dialog reads to
   * choose between a password and a retyped email. It is here rather than derived in the
   * client from `provider` because the client DID derive it, as `provider !== 'GOOGLE'`, while
   * POST /signatures branches on `passwordHash`. Those agree only while GOOGLE is the sole
   * federated provider — add a second one and the dialog shows a password field for an account
   * the server will not accept one from, which makes electronic signing unreachable for those
   * users with nothing logged anywhere.
   *
   * Read off the row on every request, so a password set or cleared takes effect immediately.
   */
  hasPassword: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** True when this request was authenticated by an X-API-Key credential. */
      apiKeyAuth?: boolean;
    }
  }
}

export function setAuthCookie(res: Response, userId: number): void {
  const token = jwt.sign({ sub: String(userId) }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: SECURE_COOKIES,
    maxAge: 7 * 24 * 3600 * 1000,
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME);
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    // Already authenticated upstream (e.g. by an X-API-Key machine credential).
    if (req.user) {
      next();
      return;
    }
    const token = (req.cookies as Record<string, string> | undefined)?.[COOKIE_NAME];
    if (!token) throw new HttpError(401, 'Not authenticated');
    const payload = jwt.verify(token, JWT_SECRET) as { sub?: string; kind?: string };
    // A supplier-portal token is signed with the same secret, so the kind claim is what
    // keeps an external account out of the internal API (rule P1).
    if (payload.kind) throw new HttpError(401, 'Not authenticated');
    const userId = Number(payload.sub);
    if (!Number.isInteger(userId)) throw new HttpError(401, 'Not authenticated');
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new HttpError(401, 'Not authenticated');
    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      avatarUrl: user.avatarUrl,
      provider: user.provider,
      hasPassword: user.passwordHash !== null,
    };
    next();
  } catch (err) {
    next(err instanceof HttpError ? err : new HttpError(401, 'Not authenticated'));
  }
}
