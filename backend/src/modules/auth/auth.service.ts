import crypto from 'crypto';
import { Prisma, UserRole } from '@prisma/client';
import { getEnv } from '../../config/env';
import { getPrisma } from '../../infra/db';
import { AppError } from '../../infra/errors';
import { logger } from '../../infra/logger';
import {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from './auth.schema';
import { AccessTokenPayload, AuthResponse, SafeUserResponse } from './auth.types';
import { signAccessToken } from './jwt';
import { hashPassword, verifyPassword } from './password';

const safeUserSelect = {
  id: true,
  email: true,
  role: true,
  createdAt: true,
  customer: {
    select: { id: true, name: true, phone: true },
  },
  restaurant: {
    select: { id: true, name: true, lat: true, lng: true },
  },
  rider: {
    select: {
      id: true,
      name: true,
      capacity: true,
      reservedCount: true,
      activeAssignmentsCount: true,
      isActive: true,
    },
  },
} as const;

function buildTokenPayload(user: SafeUserResponse): AccessTokenPayload {
  return {
    sub: user.id,
    email: user.email,
    role: user.role,
    ...(user.customer?.id ? { customerId: user.customer.id } : {}),
    ...(user.restaurant?.id ? { restaurantId: user.restaurant.id } : {}),
    ...(user.rider?.id ? { riderId: user.rider.id } : {}),
  };
}

export async function registerUser(input: RegisterInput): Promise<AuthResponse> {
  const prisma = getPrisma();
  const passwordHash = await hashPassword(input.password);

  try {
    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          role: input.role,
          ...(input.role === UserRole.CUSTOMER
            ? {
                customer: {
                  create: {
                    name: input.name,
                    phone: input.phone ?? null,
                  },
                },
              }
            : {}),
          ...(input.role === UserRole.RESTAURANT
            ? {
                restaurant: {
                  create: {
                    name: input.name,
                    lat: input.lat,
                    lng: input.lng,
                  },
                },
              }
            : {}),
          ...(input.role === UserRole.RIDER
            ? {
                rider: {
                  create: {
                    name: input.name,
                    capacity: input.capacity,
                  },
                },
              }
            : {}),
        },
        select: safeUserSelect,
      });

      return createdUser;
    });

    const token = signAccessToken(buildTokenPayload(user));
    return { token, user };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(409, 'CONFLICT', 'An account with this email already exists');
    }
    throw err;
  }
}

export async function loginUser(input: LoginInput): Promise<AuthResponse> {
  const prisma = getPrisma();

  const record = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      ...safeUserSelect,
      passwordHash: true,
    },
  });

  if (!record) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
  }

  const valid = await verifyPassword(input.password, record.passwordHash);
  if (!valid) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
  }

  const { passwordHash: _omitted, ...safeUser } = record;
  const token = signAccessToken(buildTokenPayload(safeUser));
  return { token, user: safeUser };
}

export async function getCurrentUser(userId: string): Promise<SafeUserResponse> {
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: safeUserSelect,
  });

  if (!user) {
    throw new AppError(404, 'NOT_FOUND', 'User not found');
  }

  return user;
}

const GENERIC_FORGOT_PASSWORD_MESSAGE =
  'If an account with that email exists, a password reset link has been sent.';

function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function requestPasswordReset(
  input: ForgotPasswordInput
): Promise<{ message: string; devResetUrl?: string }> {
  const env = getEnv();
  const prisma = getPrisma();

  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, email: true },
  });

  if (!user) {
    return { message: GENERIC_FORGOT_PASSWORD_MESSAGE };
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.PASSWORD_RESET_TOKEN_TTL_MINUTES * 60 * 1000);

  await prisma.$transaction(async (tx) => {
    // Invalidate any previous unused reset tokens for this user
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    });

    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  const resetUrl = `${env.FRONTEND_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(
    rawToken
  )}`;

  const allowDevPreview =
    env.NODE_ENV !== 'production' && env.ENABLE_DEV_PASSWORD_RESET_PREVIEW;

  if (allowDevPreview) {
    logger.info({ email: user.email, expiresAt }, 'Generated development password reset link');
    return {
      message: GENERIC_FORGOT_PASSWORD_MESSAGE,
      devResetUrl: resetUrl,
    };
  }

  // Production SMTP integration hook: send resetUrl via configured email provider here.
  logger.info({ email: user.email, expiresAt }, 'Password reset token created (SMTP pending)');
  return { message: GENERIC_FORGOT_PASSWORD_MESSAGE };
}

export async function resetPassword(
  input: ResetPasswordInput
): Promise<{ message: string }> {
  const prisma = getPrisma();
  const tokenHash = hashResetToken(input.token);
  const now = new Date();
  const newPasswordHash = await hashPassword(input.password);

  await prisma.$transaction(async (tx) => {
    const tokenRecord = await tx.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });

    if (!tokenRecord || tokenRecord.usedAt !== null || tokenRecord.expiresAt <= now) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid or expired reset link');
    }

    // Atomic single-use guard to prevent concurrent replay of the same token
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: tokenRecord.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });

    if (claimed.count !== 1) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid or expired reset link');
    }

    await tx.user.update({
      where: { id: tokenRecord.userId },
      data: { passwordHash: newPasswordHash },
    });
  });

  return { message: 'Password has been reset successfully. You can now sign in.' };
}
