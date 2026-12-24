import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';
import { LoyaltyAccount } from '../models/LoyaltyAccount.js';
import { Order } from '../models/Order.js';
import { normalizePhone, sendMessage, isMessagingConfigured } from './notificationService.js';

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

/** Points for a bill: floor(rupees × rate / 100). 1 point = ₹1 on redemption. */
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

/**
 * Sends a 6-digit code to the guest's phone so they can spend points. The reply is the same
 * whether or not the number has points, so balances aren't revealed to strangers.
 */
export async function requestLoyaltyCode({ cafe, phone: rawPhone, channel = 'sms' }) {
  requireLoyalty(cafe);
  const phone = normalizePhone(rawPhone);
  if (!phone) throw loyaltyError('Enter a valid mobile number.', 400);
  const ch = channel === 'whatsapp' ? 'whatsapp' : 'sms';

  const { nodeEnv } = getEnv();
  const canDeliver = isMessagingConfigured(ch) || nodeEnv !== 'production';
  if (!canDeliver) {
    throw loyaltyError('Points can be redeemed at the counter for now.', 503);
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const account = await LoyaltyAccount.findOneAndUpdate(
    { cafeId: cafe._id, phone, pointsBalance: { $gt: 0 } },
    { $set: { otpHash: hashCode(code), otpExpiresAt: new Date(Date.now() + OTP_TTL_MS), otpAttempts: 0 } },
    { new: true }
  );

  const result = { sent: true, channel: ch };
  if (account) {
    await sendMessage({
      channel: ch,
      to: phone,
      body: `${cafe.name}: your code to use loyalty points is ${code}. It expires in 10 minutes.`,
    });
    // Without a messaging provider, development/test builds return the code so the flow can be tried
    if (!isMessagingConfigured(ch) && nodeEnv !== 'production') {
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

  const account = await LoyaltyAccount.findOne({ cafeId: cafe._id, phone }).select(
    '+otpHash +otpExpiresAt +otpAttempts'
  );
  if (!account || !account.otpHash || !account.otpExpiresAt || account.otpExpiresAt < new Date()) {
    throw loyaltyError('That code has expired. Request a new one.', 401);
  }
  if (account.otpAttempts >= OTP_MAX_ATTEMPTS) {
    throw loyaltyError('Too many wrong attempts. Request a new code.', 429);
  }
  const expected = Buffer.from(account.otpHash, 'hex');
  const actual = Buffer.from(hashCode(clean), 'hex');
  if (!crypto.timingSafeEqual(expected, actual)) {
    await LoyaltyAccount.updateOne({ _id: account._id }, { $inc: { otpAttempts: 1 } });
    throw loyaltyError('That code is not right.', 401);
  }
  await LoyaltyAccount.updateOne(
    { _id: account._id },
    { $set: { otpHash: null, otpExpiresAt: null, otpAttempts: 0 } }
  );

  const token = jwt.sign(
    { typ: 'loyalty', cafeId: cafe._id.toString(), phone },
    getEnv().jwtSecret,
    { expiresIn: LOYALTY_TOKEN_TTL }
  );
  return { loyaltyToken: token, pointsBalance: account.pointsBalance, ...getLoyaltyConfig(cafe) };
}

export function verifyLoyaltyToken(token, cafe) {
  try {
    const payload = jwt.verify(String(token || ''), getEnv().jwtSecret);
    if (payload?.typ !== 'loyalty' || payload.cafeId !== cafe._id.toString()) throw new Error('scope');
    return payload.phone;
  } catch {
    throw loyaltyError('Your points session expired. Verify your number again.', 401);
  }
}

/** Largest number of points usable on a bill of `payablePaise`. */
export function maxRedeemablePoints(payablePaise, cafe, balance) {
  const { maxRedeemPercent } = getLoyaltyConfig(cafe);
  const capPaise = Math.floor((payablePaise * maxRedeemPercent) / 100);
  return Math.max(0, Math.min(balance, Math.floor(capPaise / 100)));
}

/** Credits points once an order is served (only if the guest shared a phone number). */
export async function awardLoyaltyPoints({ cafe, order }) {
  if (!getLoyaltyConfig(cafe).enabled) return null;
  const phone = normalizePhone(order?.customerDetails?.phone || '');
  if (!phone || order.loyaltyPointsEarned !== null) return null;
  const points = pointsForBill(order.totalPaise, cafe);

  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, loyaltyPointsEarned: null },
    { $set: { loyaltyPointsEarned: points } },
    { new: true }
  );
  if (!claimed || points <= 0) return claimed ? 0 : null;

  await LoyaltyAccount.findOneAndUpdate(
    { cafeId: cafe._id, phone },
    {
      $inc: { pointsBalance: points, lifetimePoints: points, visits: 1 },
      $set: { lastVisitAt: new Date() },
      $setOnInsert: { name: order.customerDetails?.name && order.customerDetails.name !== 'Guest' ? order.customerDetails.name : '' },
    },
    { upsert: true }
  );
  return points;
}
