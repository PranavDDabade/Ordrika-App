import mongoose from 'mongoose';
import { Coupon, COUPON_TYPES } from '../models/Coupon.js';
import { createAdminError, recordAdminAudit, toObjectId } from './admin/adminHelpers.js';

function couponError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function normalizeCouponCode(raw) {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

export function formatCoupon(c) {
  return {
    id: c._id.toString(),
    code: c.code,
    description: c.description || '',
    type: c.type,
    value: c.value,
    maxDiscountPaise: c.maxDiscountPaise ?? null,
    minOrderPaise: c.minOrderPaise || 0,
    startsAt: c.startsAt || null,
    endsAt: c.endsAt || null,
    usageLimit: c.usageLimit ?? null,
    usedCount: c.usedCount || 0,
    active: Boolean(c.active),
    showToGuests: Boolean(c.showToGuests),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/** Short guest-facing label, e.g. "10% off (up to ₹100)" or "₹50 off". */
export function describeCouponOffer(c) {
  const rupees = (p) => `₹${(p / 100).toFixed(p % 100 === 0 ? 0 : 2)}`;
  if (c.type === 'percent') {
    const pct = c.value / 100;
    const base = `${Number.isInteger(pct) ? pct : pct.toFixed(1)}% off`;
    return c.maxDiscountPaise ? `${base} (up to ${rupees(c.maxDiscountPaise)})` : base;
  }
  return `${rupees(c.value)} off`;
}

/** Discount in paise for a subtotal; never more than the subtotal. */
export function computeCouponDiscount(coupon, subtotalPaise) {
  let discount =
    coupon.type === 'percent'
      ? Math.floor((subtotalPaise * coupon.value) / 10000)
      : coupon.value;
  if (coupon.maxDiscountPaise) discount = Math.min(discount, coupon.maxDiscountPaise);
  return Math.max(0, Math.min(discount, subtotalPaise));
}

/**
 * Loads an active coupon and checks dates, minimum spend and usage limit.
 * Throws a guest-readable 400/404/409 error when it can't be applied.
 */
export async function resolveApplicableCoupon({ cafeId, code, subtotalPaise, now = new Date(), session = null }) {
  const clean = normalizeCouponCode(code);
  if (!clean) throw couponError('Enter a coupon code.', 400);

  const coupon = await Coupon.findOne(
    { cafeId, code: clean, active: true },
    null,
    session ? { session } : {}
  );
  if (!coupon) throw couponError('This coupon code is not valid.', 404);
  if (coupon.startsAt && coupon.startsAt > now) throw couponError('This coupon is not active yet.', 409);
  if (coupon.endsAt && coupon.endsAt < now) throw couponError('This coupon has expired.', 409);
  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
    throw couponError('This coupon has reached its usage limit.', 409);
  }
  if (subtotalPaise < (coupon.minOrderPaise || 0)) {
    const need = ((coupon.minOrderPaise - subtotalPaise) / 100).toFixed(2);
    throw couponError(`Add ₹${need} more to use this coupon.`, 409);
  }

  return { coupon, discountPaise: computeCouponDiscount(coupon, subtotalPaise) };
}

/** Atomically counts one use; fails if a concurrent order took the last one. */
export async function consumeCouponUse(coupon, session) {
  const filter = { _id: coupon._id, active: true };
  if (coupon.usageLimit) filter.usedCount = { $lt: coupon.usageLimit };
  const updated = await Coupon.findOneAndUpdate(filter, { $inc: { usedCount: 1 } }, { new: true, session });
  if (!updated) throw couponError('This coupon has reached its usage limit.', 409);
  return updated;
}

export async function releaseCouponUse({ cafeId, code }, session = null) {
  if (!code) return;
  await Coupon.updateOne(
    { cafeId, code, usedCount: { $gt: 0 } },
    { $inc: { usedCount: -1 } },
    session ? { session } : {}
  );
}

// ─── Admin CRUD ───────────────────────────────────────────────────────────────

function parseOptionalDate(raw, label) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw createAdminError(`${label} is not a valid date.`, 400);
  return d;
}

function parseOptionalPositiveInt(raw, label, { allowNull = true } = {}) {
  if (raw === undefined) return undefined;
  if ((raw === null || raw === '') && allowNull) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw createAdminError(`${label} must be a whole number.`, 400);
  return n;
}

function applyCouponFields(target, body, { isCreate }) {
  if (isCreate || body.code !== undefined) {
    const code = normalizeCouponCode(body.code);
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) {
      throw createAdminError('Code must be 3–24 letters, numbers, - or _.', 400);
    }
    target.code = code;
  }
  if (isCreate || body.type !== undefined) {
    if (!COUPON_TYPES.includes(body.type)) throw createAdminError('type must be "percent" or "flat".', 400);
    target.type = body.type;
  }
  if (isCreate || body.value !== undefined) {
    const v = Number(body.value);
    if (!Number.isInteger(v) || v < 1) throw createAdminError('value must be a positive whole number.', 400);
    if (target.type === 'percent' && v > 10000) throw createAdminError('A percent coupon cannot exceed 100%.', 400);
    target.value = v;
  }
  if (body.description !== undefined) target.description = String(body.description || '').trim().slice(0, 140);
  const maxDiscount = parseOptionalPositiveInt(body.maxDiscountPaise, 'maxDiscountPaise');
  if (maxDiscount !== undefined) target.maxDiscountPaise = maxDiscount || null;
  const minOrder = parseOptionalPositiveInt(body.minOrderPaise, 'minOrderPaise');
  if (minOrder !== undefined) target.minOrderPaise = minOrder || 0;
  const usageLimit = parseOptionalPositiveInt(body.usageLimit, 'usageLimit');
  if (usageLimit !== undefined) target.usageLimit = usageLimit || null;
  const startsAt = parseOptionalDate(body.startsAt, 'startsAt');
  if (startsAt !== undefined) target.startsAt = startsAt;
  const endsAt = parseOptionalDate(body.endsAt, 'endsAt');
  if (endsAt !== undefined) target.endsAt = endsAt;
  if (body.active !== undefined) target.active = Boolean(body.active);
  if (body.showToGuests !== undefined) target.showToGuests = Boolean(body.showToGuests);
  if (target.startsAt && target.endsAt && target.endsAt < target.startsAt) {
    throw createAdminError('End date must be after the start date.', 400);
  }
}

export async function listAdminCoupons({ cafeId }) {
  const coupons = await Coupon.find({ cafeId: toObjectId(cafeId, 'cafeId') }).sort({ createdAt: -1 });
  return { coupons: coupons.map(formatCoupon) };
}

export async function createAdminCoupon({ cafeId, workspaceName, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const doc = { cafeId: cafeObjectId };
  applyCouponFields(doc, body, { isCreate: true });
  let created;
  try {
    created = await Coupon.create(doc);
  } catch (err) {
    if (err?.code === 11000) throw createAdminError(`Coupon code "${doc.code}" already exists.`, 409);
    throw err;
  }
  await recordAdminAudit({ cafeId, workspaceName, user, action: 'admin.coupon.created', event: `Created coupon ${created.code}` });
  return { coupon: formatCoupon(created) };
}

export async function updateAdminCoupon({ cafeId, workspaceName, user, couponId, body = {} }) {
  const coupon = await Coupon.findOne({ _id: toObjectId(couponId, 'couponId'), cafeId: toObjectId(cafeId, 'cafeId') });
  if (!coupon) throw createAdminError('Coupon not found.', 404);
  applyCouponFields(coupon, body, { isCreate: false });
  try {
    await coupon.save();
  } catch (err) {
    if (err?.code === 11000) throw createAdminError(`Coupon code "${coupon.code}" already exists.`, 409);
    throw err;
  }
  await recordAdminAudit({ cafeId, workspaceName, user, action: 'admin.coupon.updated', event: `Updated coupon ${coupon.code}` });
  return { coupon: formatCoupon(coupon) };
}

export async function deleteAdminCoupon({ cafeId, workspaceName, user, couponId }) {
  const deleted = await Coupon.findOneAndDelete({
    _id: toObjectId(couponId, 'couponId'),
    cafeId: toObjectId(cafeId, 'cafeId'),
  });
  if (!deleted) throw createAdminError('Coupon not found.', 404);
  await recordAdminAudit({ cafeId, workspaceName, user, action: 'admin.coupon.deleted', event: `Deleted coupon ${deleted.code}` });
  return { deletedId: deleted._id.toString() };
}

/** Public: active coupons a guest may see as offers (no usage counts exposed). */
export async function listPublicOffers(cafeId, now = new Date()) {
  const coupons = await Coupon.find({
    cafeId: new mongoose.Types.ObjectId(cafeId),
    active: true,
    showToGuests: true,
    $and: [
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(5);
  return coupons
    .filter((c) => !c.usageLimit || c.usedCount < c.usageLimit)
    .map((c) => ({
      code: c.code,
      label: describeCouponOffer(c),
      description: c.description || '',
      minOrderPaise: c.minOrderPaise || 0,
    }));
}
