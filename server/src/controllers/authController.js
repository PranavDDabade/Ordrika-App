import crypto from 'crypto';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Cafe } from '../models/Cafe.js';
import { Counter } from '../models/Counter.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { getEnv } from '../config/env.js';
import { parseDurationToMs, signAccessToken } from '../utils/jwt.js';
import { isValidIanaTimezone } from '../utils/timezone.js';
import { formatBranding } from '../services/brandingService.js';
import { createSignupSubscription } from '../services/subscription/subscriptionAccessService.js';
import { appUrl, sendEmail } from '../services/emailService.js';
import { welcomeEmail } from '../services/emailTemplates.js';
import {
  FORGOT_PASSWORD_MESSAGE,
  normalizeEmail,
  requestPasswordReset,
  resetPassword,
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
  const json = typeof user.toJSON === 'function' ? user.toJSON() : { ...user };
  const rawCafeId = json.cafeId && json.cafeId._id ? json.cafeId._id : json.cafeId;
  const resolvedCafe = cafeDoc || (json.cafeId && json.cafeId.name ? json.cafeId : null);

  return {
    id: String(json._id),
    name: json.name,
    email: json.email,
    role: json.role,
    cafeId: rawCafeId ? String(rawCafeId) : null,
    cafe: resolvedCafe
      ? {
          id: String(resolvedCafe._id),
          name: resolvedCafe.name,
          slug: resolvedCafe.slug,
          status: resolvedCafe.status,
          location: resolvedCafe.location || '',
          // Staff screens wear the cafe's colours too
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
 * Authenticates cafe staff or platform admins using email + password.
 * If an email belongs to multiple cafes and neither cafeId nor cafeSlug is supplied,
 * verifies password first and returns a 409 workspace selection prompt rather than guessing.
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
    const query = { email: normalizedEmail };

    if (cafeId !== undefined && cafeId !== null && cafeId !== '') {
      if (!mongoose.Types.ObjectId.isValid(String(cafeId))) {
        return next(createHttpError('Invalid cafeId format.', 400));
      }
      query.cafeId = new mongoose.Types.ObjectId(String(cafeId));
    } else if (cafeSlug && typeof cafeSlug === 'string') {
      const targetCafe = await Cafe.findOne({ slug: cafeSlug.trim().toLowerCase() }).select('_id');
      if (!targetCafe) {
        return next(createHttpError('Invalid email or password.', 401));
      }
      query.cafeId = targetCafe._id;
    }

    const candidates = await User.find(query)
      .select('+passwordHash +activeSessions')
      .populate('cafeId', '_id name slug status location branding');

    if (candidates.length === 0) {
      return next(createHttpError('Invalid email or password.', 401));
    }

    let user = null;

    if (candidates.length === 1) {
      const candidate = candidates[0];
      const isMatch = await candidate.comparePassword(password);
      if (!isMatch) {
        return next(createHttpError('Invalid email or password.', 401));
      }
      user = candidate;
    } else {
      const matchedUsers = [];
      for (const candidate of candidates) {
        if (await candidate.comparePassword(password)) {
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
            cafeId: m.cafeId ? String(m.cafeId._id || m.cafeId) : null,
            cafeName: m.cafeId?.name || 'CafeFlow Platform',
            cafeSlug: m.cafeId?.slug || null,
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

    if (!user.isLoginAllowed()) {
      return next(createHttpError('Account is not active.', 403));
    }

    if (user.cafeId && user.cafeId.status === 'Suspended') {
      return next(
        createHttpError('This cafe workspace is suspended. Contact CafeFlow support.', 403)
      );
    }

    const env = getEnv();
    const sessionId = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + parseDurationToMs(env.jwtExpiresIn));

    user.registerSession(sessionId, expiresAt);
    user.lastLoginAt = new Date();
    await user.save();

    const token = signAccessToken({
      userId: user._id.toString(),
      role: user.role,
      sessionId,
    });

    const populatedCafe = user.cafeId && user.cafeId.name ? user.cafeId : null;

    return res.status(200).json({
      ok: true,
      data: {
        token,
        expiresIn: env.jwtExpiresIn,
        user: serializeAuthUser(user, populatedCafe),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/auth/me
 * Returns the authenticated user's safe profile and workspace metadata.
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
 * Revokes the current session identifier hash (or all sessions if allSessions=true).
 */
export async function logout(req, res, next) {
  try {
    const allSessions = Boolean(req.body?.allSessions || req.body?.allDevices);

    if (allSessions) {
      await User.updateOne(
        { _id: req.auth.userId },
        {
          $set: { activeSessions: [] },
          $inc: { tokenVersion: 1 },
        }
      );
    } else {
      const sessionIdHash = User.hashToken(req.auth.sessionId);
      await User.updateOne(
        { _id: req.auth.userId },
        {
          $pull: { activeSessions: { sessionIdHash } },
        }
      );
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
 * Verifies a one-time invitation token, sets the staff password, activates the account,
 * and invalidates the invitation token.
 */
export async function acceptInvite(req, res, next) {
  try {
    const { token, password } = req.body || {};

    if (!token || typeof token !== 'string' || !token.trim()) {
      return next(createHttpError('Invitation token is required.', 400));
    }

    if (!password || typeof password !== 'string' || password.length < 8) {
      return next(createHttpError('Password must be at least 8 characters long.', 400));
    }

    const inviteTokenHash = User.hashToken(token.trim());
    const user = await User.findOne({ inviteTokenHash }).select(
      '+passwordHash +inviteTokenHash +inviteExpiresAt +activeSessions'
    );

    if (!user) {
      return next(createHttpError('Invalid or already used invitation token.', 400));
    }

    if (user.status !== 'Invite pending') {
      return next(createHttpError('This invitation has already been processed or is invalid.', 400));
    }

    if (!user.inviteExpiresAt || user.inviteExpiresAt.getTime() <= Date.now()) {
      return next(createHttpError('Invitation token has expired.', 400));
    }

    await user.setPassword(password);
    user.status = 'Active';
    user.inviteTokenHash = null;
    user.inviteExpiresAt = null;
    user.inviteUsedAt = new Date();
    user.revokeAllSessions();

    await user.save();

    let cafe = null;
    if (user.cafeId) {
      cafe = await Cafe.findById(user.cafeId).select('_id name slug status location branding');
    }

    return res.status(200).json({
      ok: true,
      message: 'Invitation accepted. Account is now active.',
      data: {
        user: serializeAuthUser(user, cafe),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/register
 * Public self-service signup for creating a new Cafe workspace and its Owner admin account.
 * Strictly forces role='owner' on a newly created Cafe inside a MongoDB transaction.
 */
export async function registerCafeOwner(req, res, next) {
  try {
    const body = req.body || {};
    const ownerName = typeof (body.ownerName ?? body.name) === 'string'
      ? String(body.ownerName ?? body.name).trim()
      : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const cafeName = typeof body.cafeName === 'string' ? body.cafeName.trim() : '';
    const rawSlug = typeof body.cafeSlug === 'string' && body.cafeSlug.trim()
      ? body.cafeSlug.trim().toLowerCase()
      : slugifyCafeName(cafeName);
    const location = typeof body.location === 'string' ? body.location.trim().slice(0, 120) : '';
    const address = typeof body.address === 'string' ? body.address.trim().slice(0, 200) : '';
    const timezone = typeof body.timezone === 'string' && body.timezone.trim()
      ? body.timezone.trim()
      : 'Asia/Kolkata';

    if (!ownerName || ownerName.length > 120) {
      return next(createHttpError('Owner name is required (1–120 characters).', 400));
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return next(createHttpError('A valid email address is required.', 400));
    }
    if (!password || password.length < 8) {
      return next(createHttpError('Password must be at least 8 characters long.', 400));
    }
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

    const env = getEnv();
    const passwordHash = await User.hashPassword(password);
    const sessionId = crypto.randomBytes(24).toString('hex');
    const sessionIdHash = User.hashToken(sessionId);
    const expiresAt = new Date(Date.now() + parseDurationToMs(env.jwtExpiresIn));

    const mongoSession = await mongoose.startSession();
    let createdCafe = null;
    let createdOwner = null;
    let createdSubscription = null;

    try {
      await mongoSession.withTransaction(async () => {
        const slugTaken = await Cafe.exists({ slug: rawSlug }).session(mongoSession);
        if (slugTaken) {
          throw createHttpError(
            `A cafe with URL slug "${rawSlug}" already exists. Please choose a different cafe URL slug.`,
            409
          );
        }

        const [cafeDoc] = await Cafe.create(
          [
            {
              name: cafeName,
              slug: rawSlug,
              contactEmail: email,
              location,
              address,
              timezone,
              status: 'Active',
              taxRateBps: 0,
              shiftDetails: undefined,
            },
          ],
          { session: mongoSession }
        );
        createdCafe = cafeDoc;

        await Counter.create(
          [
            {
              cafeId: cafeDoc._id,
              name: 'orderNumber',
              seq: 1000,
            },
          ],
          { session: mongoSession }
        );

        const [ownerDoc] = await User.create(
          [
            {
              name: ownerName,
              email,
              passwordHash,
              role: 'owner',
              cafeId: cafeDoc._id,
              status: 'Active',
              shiftDetails: { floor: 'All', shiftHours: 'Full access' },
              lastLoginAt: new Date(),
              activeSessions: [{ sessionIdHash, expiresAt }],
            },
          ],
          { session: mongoSession }
        );
        createdOwner = ownerDoc;

        // Every new cafe starts with its free trial, saved together with the account
        createdSubscription = await createSignupSubscription({
          cafe: cafeDoc,
          ownerEmail: email,
          session: mongoSession,
        });

        await SecurityEvent.create(
          [
            {
              event: `Registered cafe "${cafeDoc.name}"`,
              action: 'auth.cafe.registered',
              userId: ownerDoc._id,
              userName: ownerDoc.name,
              cafeId: cafeDoc._id,
              workspaceName: cafeDoc.name,
              occurredAt: new Date(),
            },
          ],
          { session: mongoSession }
        );
      });
    } catch (err) {
      if (err?.code === 11000) {
        return next(
          createHttpError(
            'A cafe with this URL slug or email already exists. Please use a different slug.',
            409
          )
        );
      }
      throw err;
    } finally {
      await mongoSession.endSession();
    }

    const token = signAccessToken({
      userId: createdOwner._id.toString(),
      role: createdOwner.role,
      sessionId,
    });

    // Welcome email, sent after the account exists; signup never waits for it or fails on it
    const trial = createdSubscription?.trial;
    const trialDays =
      createdSubscription?.status === 'Trial' && trial?.endsAt && trial?.startedAt
        ? Math.round((trial.endsAt.getTime() - trial.startedAt.getTime()) / 86400000)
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
      idempotencyKey: `welcome-${createdOwner._id}`,
    }).catch(() => {});

    return res.status(201).json({
      ok: true,
      message: 'Cafe and owner account created successfully.',
      data: {
        token,
        expiresIn: env.jwtExpiresIn,
        user: serializeAuthUser(createdOwner, createdCafe),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/auth/forgot-password
 * Replies straight away with the same message whether or not the email has an account (and before
 * any lookup, so response time reveals nothing), then creates the links and sends the email.
 */
export async function forgotPassword(req, res, next) {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email) return next(createHttpError('A valid email address is required.', 400));

    res.status(200).json({ ok: true, message: FORGOT_PASSWORD_MESSAGE });

    requestPasswordReset({ email, ip: req.ip }).catch((err) => {
      console.error(`[password-reset] request failed: ${err?.message || err}`);
    });
    return undefined;
  } catch (err) {
    return next(err);
  }
}

/** POST /api/auth/reset-password/verify { token } — who the link is for (masked email, cafe). */
export async function verifyResetToken(req, res, next) {
  try {
    const data = await verifyPasswordResetToken({ token: req.body?.token });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

/** POST /api/auth/reset-password { token, password } */
export async function resetPasswordHandler(req, res, next) {
  try {
    const result = await resetPassword({
      token: req.body?.token,
      password: req.body?.password,
      ip: req.ip,
    });
    return res.status(200).json({
      ok: true,
      message: 'Your password has been changed. Sign in with your new password.',
      data: { cafeSlug: result.cafeSlug },
    });
  } catch (err) {
    return next(err);
  }
}
