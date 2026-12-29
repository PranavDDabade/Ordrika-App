import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { normalizePhone, sendMessage, canMessageGuests } from './notificationService.js';

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const LOYALTY_TOKEN_TTL = '30m';

function loyaltyError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function getLoyaltyConfig(cafe) {
  const l = cafe?.loyalty || {};
  return {
    enabled: Boolean(l.enabled),
    pointsPer100Rupees: Number.isFinite(l.pointsPer100Rupees) ? l.pointsPer100Rupees : 5,
    minRedeemPoints: Number.isFinite(l.minRedeemPoints) ? l.minRedeemPoints : 50,
    maxRedeemPercent: Number.isFinite(l.maxRedeemPercent) ? l.maxRedeemPercent : 20,
  };
}

export function pointsForBill(totalPaise, cafe) {
  const { pointsPer100Rupees } = getLoyaltyConfig(cafe);
  return Math.max(0, Math.floor((totalPaise / 100) * (pointsPer100Rupees / 100)));
}

function hashCode(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

function requireLoyalty(cafe) {
  if (!getLoyaltyConfig(cafe).enabled) {
    throw loyaltyError('This cafe does not run a loyalty programme.', 404);
  }
}

export async function requestLoyaltyCode({ cafe, phone: rawPhone, channel = 'sms' }) {
  requireLoyalty(cafe);
  const phone = normalizePhone(rawPhone);
  if (!phone) throw loyaltyError('Enter a valid mobile number.', 400);
  const ch = channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const cafeId = String(cafe.id || cafe._id);

  const { nodeEnv } = getEnv();
  const connected = await canMessageGuests({ cafeId, channel: ch, template: 'loyalty_code' });
  if (!connected && nodeEnv === 'production') {
    throw loyaltyError('Points can be redeemed at the counter for now.', 503);
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const updated = await prisma.loyaltyAccount.updateMany({
    where: { cafeId, phone, pointsBalance: { gt: 0 } },
    data: {
      otpHash: hashCode(code),
      otpExpiresAt: new Date(Date.now() + OTP_TTL_MS),
      otpAttempts: 0,
    },
  });

  const result = { sent: true, channel: ch };
  if (updated.count > 0) {
    await sendMessage({
      cafeId,
      channel: ch,
      to: phone,
      body: `${cafe.name}: your code to use loyalty points is ${code}. It expires in 10 minutes.`,
      whatsapp: { template: 'loyalty_code', values: [code] },
    });
    if (!connected && nodeEnv !== 'production') {
      result.devCode = code;
    }
  }
  return result;
}

export async function verifyLoyaltyCode({ cafe, phone: rawPhone, code }) {
  requireLoyalty(cafe);
  const phone = normalizePhone(rawPhone);
  const clean = String(code || '').trim();
  if (!phone || !/^\d{6}$/.test(clean)) throw loyaltyError('Enter the 6-digit code.', 400);

  const cafeId = String(cafe.id || cafe._id);
  const account = await prisma.loyaltyAccount.findUnique({
    where: { cafeId_phone: { cafeId, phone } },
  });
  if (!account || !account.otpHash || !account.otpExpiresAt || new Date(account.otpExpiresAt) < new Date()) {
    throw loyaltyError('That code has expired. Request a new one.', 401);
  }
  if (account.otpAttempts >= OTP_MAX_ATTEMPTS) {
    throw loyaltyError('Too many wrong attempts. Request a new code.', 429);
  }
  const expected = Buffer.from(account.otpHash, 'hex');
  const actual = Buffer.from(hashCode(clean), 'hex');
  if (!crypto.timingSafeEqual(expected, actual)) {
    await prisma.loyaltyAccount.update({
      where: { id: account.id },
      data: { otpAttempts: { increment: 1 } },
    });
    throw loyaltyError('That code is not right.', 401);
  }
  await prisma.loyaltyAccount.update({
    where: { id: account.id },
    data: { otpHash: null, otpExpiresAt: null, otpAttempts: 0 },
  });

  const token = jwt.sign(
    { typ: 'loyalty', cafeId, phone },
    getEnv().jwtSecret,
    { expiresIn: LOYALTY_TOKEN_TTL }
  );
  return { loyaltyToken: token, pointsBalance: account.pointsBalance, ...getLoyaltyConfig(cafe) };
}

export function verifyLoyaltyToken(token, cafe) {
  const cafeId = String(cafe.id || cafe._id);
  try {
    const payload = jwt.verify(String(token || ''), getEnv().jwtSecret);
    if (payload?.typ !== 'loyalty' || payload.cafeId !== cafeId) throw new Error('scope');
    return payload.phone;
  } catch {
    throw loyaltyError('Your points session expired. Verify your number again.', 401);
  }
}

export function maxRedeemablePoints(payablePaise, cafe, balance) {
  const { maxRedeemPercent } = getLoyaltyConfig(cafe);
  const capPaise = Math.floor((payablePaise * maxRedeemPercent) / 100);
  return Math.max(0, Math.min(balance, Math.floor(capPaise / 100)));
}

export async function awardLoyaltyPoints({ cafe, order }) {
  if (!getLoyaltyConfig(cafe).enabled) return null;
  const phone = normalizePhone(order?.customerDetails?.phone || '');
  if (!phone || order.loyaltyPointsEarned !== null) return null;
  const points = pointsForBill(order.totalPaise, cafe);
  const orderId = String(order.id || order._id);
  const cafeId = String(cafe.id || cafe._id);

  const claimed = await prisma.order.updateMany({
    where: { id: orderId, loyaltyPointsEarned: null },
    data: { loyaltyPointsEarned: points },
  });
  if (claimed.count !== 1) return null;
  if (points <= 0) return 0;

  const guestName =
    order.customerDetails?.name && order.customerDetails.name !== 'Guest'
      ? order.customerDetails.name
      : '';

  await prisma.loyaltyAccount.upsert({
    where: { cafeId_phone: { cafeId, phone } },
    create: {
      cafeId,
      phone,
      name: guestName,
      pointsBalance: points,
      lifetimePoints: points,
      visits: 1,
      lastVisitAt: new Date(),
    },
    update: {
      pointsBalance: { increment: points },
      lifetimePoints: { increment: points },
      visits: { increment: 1 },
      lastVisitAt: new Date(),
    },
  });
  return points;
}
