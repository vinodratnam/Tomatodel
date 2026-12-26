import jwt, { SignOptions } from 'jsonwebtoken';
import { getEnv } from '../../config/env';
import { AppError } from '../../infra/errors';
import { AccessTokenPayload } from './auth.types';

export function signAccessToken(payload: AccessTokenPayload): string {
  const env = getEnv();
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    algorithm: 'HS256',
  };
  return jwt.sign(payload, env.JWT_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const env = getEnv();
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null || typeof decoded.sub !== 'string') {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid token payload');
    }
    return decoded as unknown as AccessTokenPayload;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }
}
