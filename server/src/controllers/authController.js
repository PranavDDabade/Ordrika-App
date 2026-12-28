import crypto from 'crypto';
import { prisma, withTransaction } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
import {
  appendUserSession,
  comparePassword,
  compareWithNobody,
  hashPassword,
  hashToken,
  isLoginAllowed,
  removeUserSession,
  sanitizeUser,
} from '../models/User.js';
import { signAccessToken } from '../utils/jwt.js';
import { staffSessionExpiry } from '../utils/staffSession.js';
import { isValidIanaTimezone } from '../utils/timezone.js';
import { formatBranding } from '../services/brandingService.js';
import { createSignupSubscription } from '../services/subscription/subscriptionAccessService.js';
import { disconnectStaffSockets } from '../socket/socketEvents.js';
import {
  acceptPolicies,
  pendingPolicies,
  recordAcceptance,
  requireAcceptance,
} from '../services/policyService.js';
import { logError } from '../utils/logger.js';
import { appUrl, sendEmail } from '../services/emailService.js';
import { welcomeEmail } from '../services/emailTemplates.js';
import {
  FORGOT_PASSWORD_MESSAGE,
  normalizeEmail,
  requestPasswordReset,
  resetPassword,
  validateNewPassword,
  verifyPasswordResetToken,
} from '../services/passwordResetService.js';

function slugifyCafeName(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function createHttpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function serializeAuthUser(user, cafeDoc = null) {
  const json = sanitizeUser(user);
  const resolvedCafe = cafeDoc || (json.cafe && json.cafe.name ? json.cafe : null);

  return {
    id: String(json.id || json._id),
    name: json.name,
    email: json.email,
    role: json.role,
    cafeId: json.cafeId ? String(json.cafeId) : null,
    cafe: resolvedCafe
      ? {
          id: String(resolvedCafe.id || resolvedCafe._id),
          name: resolvedCafe.name,
          slug: resolvedCafe.slug,
          status: resolvedCafe.status,
          location: resolvedCafe.location || '',
          branding: formatBranding(resolvedCafe),
        }
      : null,
    status: json.status,
    shiftDetails: json.shiftDetails || { floor: '', shiftHours: '' },
    lastLoginAt: json.lastLoginAt || null,
  };
}

/**
 * POST /api/auth/login
 */
export async function login(req, res, next) {
  try {
    const { email, password, cafeId, cafeSlug } = req.body || {};

    if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return next(createHttpError('A valid email address is required.', 400));
    }

    if (!password || typeof password !== 'string') {
      return next(createHttpError('Password is required.', 400));
    }

    const normalizedEmail = email.trim().toLowerCase();
    const where = { email: normalizedEmail };

    if (cafeId !== undefined && cafeId !== null && cafeId !== '') {
      if (!isValidId(String(cafeId))) {
        return next(createHttpError('Invalid cafeId format.', 400));
      }
      where.cafeId = String(cafeId).trim();
    } else if (cafeSlug && typeof cafeSlug === 'string') {
      const targetCafe = await prisma.cafe.findUnique({
        where: { slug: cafeSlug.trim().toLowerCase() },
        select: { id: true },
      });
      if (!targetCafe) {
        await compareWithNobody(password);
        return next(createHttpError('Invalid email or password.', 401));
      }
      where.cafeId = targetCafe.id;
    }

    const candidates = await prisma.user.findMany({
      where,
      include: {
        cafe: {
          select: { id: true, name: true, slug: true, status: true, location: true, branding: true, timezone: true },
        },
      },
    });

    if (candidates.length === 0) {
      await compareWithNobody(password);
      return next(createHttpError('Invalid email or password.', 401));
    }

    let user = null;

    if (candidates.length === 1) {
      const candidate = candidates[0];
      const isMatch = await comparePassword(candidate.passwordHash, password);
      if (!isMatch) {
        return next(createHttpError('Invalid email or password.', 401));
      }
      user = candidate;
    } else {
      const matchedUsers = [];
      for (const candidate of candidates) {
        if (await comparePassword(candidate.passwordHash, password)) {
          matchedUsers.push(candidate);
        }
      }

      if (matchedUsers.length === 0) {
        return next(createHttpError('Invalid email or password.', 401));
      }

      if (matchedUsers.length > 1) {
        return res.status(409).json({
          ok: false,
          requiresCafeSelection: true,
          error: {
            message: 'Multiple cafe workspaces found for this email. Select a cafe to continue.',
            statusCode: 409,
          },
          memberships: matchedUsers.map((m) => ({
            cafeId: m.cafeId ? String(m.cafeId) : null,
            cafeName: m.cafe?.name || 'CafeFlow Platform',
            cafeSlug: m.cafe?.slug || null,
            role: m.role,
          })),
        });
      }

      user = matchedUsers[0];
    }

    if (user.status === 'Suspended') {
      return next(createHttpError('Account is suspended. Contact your administrator.', 403));
    }

    if (user.status === 'Invite pending') {
      return next(
        createHttpError('Invitation has not been accepted yet. Please accept your invite first.', 403)
      );
    }

    if (!isLoginAllowed(user)) {
      return next(createHttpError('Account is not active.', 403));
    }

    if (user.cafe && user.cafe.status === 'Suspended') {
      return next(
        createHttpError('This cafe workspace is suspended. Contact CafeFlow support.', 403)
      );
    }

    const sessionId = crypto.randomBytes(24).toString('hex');
    const expiresAt = staffSessionExpiry(user.cafe?.timezone);

    const nextSessions = appendUserSession(user.activeSessions, sessionId, expiresAt);
    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        activeSessions: nextSessions,
        lastLoginAt: new Date(),
      },
      include: {
        cafe: {
          select: { id: true, name: true, slug: true, status: true, location: true, branding: true },
        },
      },
    });

    const token = signAccessToken({
      userId: String(updatedUser.id),
      role: updatedUser.role,
      sessionId,
      expiresAt,
    });

    return res.status(200).json({
      ok: true,
      data: {
        token,
        expiresAt,
        user: serializeAuthUser(updatedUser, updatedUser.cafe),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/auth/me
 */
export async function getMe(req, res) {
  return res.status(200).json({
    ok: true,
    data: {
      user: serializeAuthUser(req.user, req.cafe),
    },
  });
}

/**
 * POST /api/auth/logout
 */
export async function logout(req, res, next) {
  try {
    const allSessions = Boolean(req.body?.allSessions || req.body?.allDevices);

    if (allSessions) {
      await prisma.user.update({
        where: { id: req.auth.userId },
        data: {
          activeSessions: [],
          tokenVersion: { increment: 1 },
        },
      });
      disconnectStaffSockets({ userId: req.auth.userId });
    } else {
      const existing = await prisma.user.findUnique({
        where: { id: req.auth.userId },
        select: { activeSessions: true },
      });
      const { nextSessions } = removeUserSession(existing?.activeSessions, req.auth.sessionId);
      await prisma.user.update({
        where: { id: req.auth.userId },
        data: { activeSessions: nextSessions },
      });
      disconnectStaffSockets({ sessionId: req.auth.sessionId });
    }

    return res.status(200).json({
      ok: true,
      message: allSessions
        ? 'Logged out from all active sessions.'
        : 'Logged out successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/accept-invite
 */
export async function acceptInvite(req, res, next) {
  try {
    const { token, password } = req.body || {};

    if (!token || typeof token !== 'string' || !token.trim()) {
      return next(createHttpError('Invitation token is required.', 400));
    }

    validateNewPassword(password);

    const inviteTokenHash = hashToken(token.trim());
    const user = await prisma.user.findFirst({
      where: { inviteTokenHash },
    });

    if (!user) {
      return next(createHttpError('Invalid or already used invitation token.', 400));
    }

    if (user.status !== 'Invite pending') {
      return next(createHttpError('This invitation has already been processed or is invalid.', 400));
    }

    if (!user.inviteExpiresAt || new Date(user.inviteExpiresAt).getTime() <= Date.now()) {
      return next(createHttpError('Invitation token has expired.', 400));
    }

    validateNewPassword(password, { email: user.email, personal: [user.name] });
    const newPasswordHash = await hashPassword(password);
    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newPasswordHash,
        status: 'Active',
        inviteTokenHash: null,
        inviteExpiresAt: null,
        inviteUsedAt: new Date(),
        activeSessions: [],
        tokenVersion: { increment: 1 },
      },
      include: {
        cafe: {
          select: { id: true, name: true, slug: true, status: true, location: true, branding: true },
        },
      },
    });

    return res.status(200).json({
      ok: true,
      message: 'Invitation accepted. Account is now active.',
      data: {
        user: serializeAuthUser(updatedUser, updatedUser.cafe),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/register
 */
export async function registerCafeOwner(req, res, next) {
  try {
    const body = req.body || {};
    const ownerName =
      typeof (body.ownerName ?? body.name) === 'string'
        ? String(body.ownerName ?? body.name).trim()
        : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const cafeName = typeof body.cafeName === 'string' ? body.cafeName.trim() : '';
    const rawSlug =
      typeof body.cafeSlug === 'string' && body.cafeSlug.trim()
        ? body.cafeSlug.trim().toLowerCase()
        : slugifyCafeName(cafeName);
    const location = typeof body.location === 'string' ? body.location.trim().slice(0, 120) : '';
    const address = typeof body.address === 'string' ? body.address.trim().slice(0, 200) : '';
    const timezone =
      typeof body.timezone === 'string' && body.timezone.trim()
        ? body.timezone.trim()
        : 'Asia/Kolkata';

    if (!ownerName || ownerName.length > 120) {
      return next(createHttpError('Owner name is required (1–120 characters).', 400));
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return next(createHttpError('A valid email address is required.', 400));
    }
    validateNewPassword(password, { email, personal: [ownerName, cafeName] });
    if (!cafeName || cafeName.length > 120) {
      return next(createHttpError('Cafe name is required (1–120 characters).', 400));
    }
    if (!rawSlug || !/^[a-z0-9-]+$/.test(rawSlug) || rawSlug.length > 80) {
      return next(
        createHttpError(
          'Cafe URL slug must contain only lowercase letters, numbers, and hyphens.',
          400
        )
      );
    }
    if (!isValidIanaTimezone(timezone)) {
      return next(createHttpError(`Invalid timezone "${timezone}".`, 400));
    }

    requireAcceptance(body.acceptedPolicies);

    const passwordHash = await hashPassword(password);
    const sessionId = crypto.randomBytes(24).toString('hex');
    const expiresAt = staffSessionExpiry(timezone);
    const initialSessions = appendUserSession([], sessionId, expiresAt);

    let createdCafe = null;
    let createdOwner = null;
    let createdSubscription = null;

    try {
      await withTransaction(async (tx) => {
        const slugTaken = await tx.cafe.findUnique({
          where: { slug: rawSlug },
          select: { id: true },
        });
        if (slugTaken) {
          throw createHttpError(
            `A cafe with URL slug "${rawSlug}" already exists. Please choose a different cafe URL slug.`,
            409
          );
        }

        const cafeDoc = await tx.cafe.create({
          data: {
            name: cafeName,
            slug: rawSlug,
            contactEmail: email,
            location,
            address,
            timezone,
            status: 'Active',
            taxRateBps: 0,
          },
        });
        createdCafe = cafeDoc;

        await tx.counter.create({
          data: {
            cafeId: cafeDoc.id,
            name: 'orderNumber',
            seq: 1000,
          },
        });

        const ownerDoc = await tx.user.create({
          data: {
            name: ownerName,
            email,
            passwordHash,
            role: 'owner',
            cafeId: cafeDoc.id,
            status: 'Active',
            shiftDetails: { floor: 'All', shiftHours: 'Full access' },
            lastLoginAt: new Date(),
            activeSessions: initialSessions,
          },
        });
        createdOwner = ownerDoc;
        await recordAcceptance({ userId: ownerDoc.id, cafeId: cafeDoc.id, context: 'signup' }, tx);

        createdSubscription = await createSignupSubscription({
          cafe: cafeDoc,
          ownerEmail: email,
          session: tx,
        });
        // Starting the trial changes the cafe's status, which the signup response includes
        createdCafe = await tx.cafe.findUnique({ where: { id: cafeDoc.id } });

        await tx.securityEvent.create({
          data: {
            event: `Registered cafe "${cafeDoc.name}"`,
            action: 'auth.cafe.registered',
            userId: ownerDoc.id,
            userName: ownerDoc.name,
            cafeId: cafeDoc.id,
            workspaceName: cafeDoc.name,
            occurredAt: new Date(),
          },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        return next(
          createHttpError(
            'A cafe with this URL slug or email already exists. Please use a different slug.',
            409
          )
        );
      }
      throw err;
    }

    const token = signAccessToken({
      userId: String(createdOwner.id),
      role: createdOwner.role,
      sessionId,
      expiresAt,
    });

    const trial = createdSubscription?.trial;
    const trialDays =
      createdSubscription?.status === 'Trial' && trial?.endsAt && trial?.startedAt
        ? Math.round((new Date(trial.endsAt).getTime() - new Date(trial.startedAt).getTime()) / 86400000)
        : 0;
    const welcome = welcomeEmail({
      ownerName: createdOwner.name,
      cafeName: createdCafe.name,
      dashboardUrl: appUrl('/admin/dashboard'),
      trialDays,
    });
    sendEmail({
      to: createdOwner.email,
      ...welcome,
      tags: [{ name: 'category', value: 'welcome' }],
      idempotencyKey: `welcome-${createdOwner.id}`,
    }).catch(() => {});

    return res.status(201).json({
      ok: true,
      message: 'Cafe and owner account created successfully.',
      data: {
        token,
        expiresAt,
        user: serializeAuthUser(createdOwner, createdCafe),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/** GET /api/auth/policies: what the signed-in owner still has to read and accept. */
export async function getPendingPolicies(req, res, next) {
  try {
    const pending = req.user.role === 'owner' ? await pendingPolicies(req.user.id) : [];
    return res.status(200).json({ ok: true, data: { pending } });
  } catch (err) {
    return next(err);
  }
}

/** POST /api/auth/policies */
export async function postAcceptedPolicies(req, res, next) {
  try {
    if (req.user.role !== 'owner') {
      return next(createHttpError('Only the cafe owner can accept these policies.', 403));
    }
    await acceptPolicies({ user: req.user, accepted: req.body?.acceptedPolicies });
    return res.status(200).json({ ok: true, data: { pending: [] } });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/forgot-password
 */
export async function forgotPassword(req, res, next) {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email) return next(createHttpError('A valid email address is required.', 400));

    res.status(200).json({ ok: true, message: FORGOT_PASSWORD_MESSAGE });

    requestPasswordReset({ email, ip: req.ip }).catch((err) => {
      logError('password-reset', err);
    });
    return undefined;
  } catch (err) {
    return next(err);
  }
}

/** POST /api/auth/reset-password/verify */
export async function verifyResetToken(req, res, next) {
  try {
    const data = await verifyPasswordResetToken({ token: req.body?.token });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

/** POST /api/auth/reset-password */
export async function resetPasswordHandler(req, res, next) {
  try {
    const result = await resetPassword({
      token: req.body?.token,
      password: req.body?.password,
      ip: req.ip,
    });
    res.locals.onPasswordReset?.(result.email);
    return res.status(200).json({
      ok: true,
      message: 'Your password has been changed. Sign in with your new password.',
      data: { cafeSlug: result.cafeSlug },
    });
  } catch (err) {
    return next(err);
  }
}
