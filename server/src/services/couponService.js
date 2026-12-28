import { LIMITS, amountProblem } from '../utils/limits.js';
import { prisma } from '../config/db.js';
import { COUPON_TYPES } from '../models/Coupon.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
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
    id: String(c.id || c._id),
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

export function describeCouponOffer(c) {
  const rupees = (p) => `₹${(p / 100).toFixed(p % 100 === 0 ? 0 : 2)}`;
  if (c.type === 'percent') {
    const pct = c.value / 100;
    const base = `${Number.isInteger(pct) ? pct : pct.toFixed(1)}% off`;
    return c.maxDiscountPaise ? `${base} (up to ${rupees(c.maxDiscountPaise)})` : base;
  }
  return `${rupees(c.value)} off`;
}

export function computeCouponDiscount(coupon, subtotalPaise) {
  let discount =
    coupon.type === 'percent'
      ? Math.floor((subtotalPaise * coupon.value) / 10000)
      : coupon.value;
  if (coupon.maxDiscountPaise) discount = Math.min(discount, coupon.maxDiscountPaise);
  return Math.max(0, Math.min(discount, subtotalPaise));
}

export async function resolveApplicableCoupon({
  cafeId,
  code,
  subtotalPaise,
  now = new Date(),
  session = null,
}) {
  const clean = normalizeCouponCode(code);
  if (!clean) throw couponError('Enter a coupon code.', 400);

  const client = session || prisma;
  const coupon = await client.coupon.findFirst({
    where: { cafeId: String(cafeId), code: clean, active: true },
  });
  if (!coupon) throw couponError('This coupon code is not valid.', 404);
  if (coupon.startsAt && new Date(coupon.startsAt) > now) {
    throw couponError('This coupon is not active yet.', 409);
  }
  if (coupon.endsAt && new Date(coupon.endsAt) < now) {
    throw couponError('This coupon has expired.', 409);
  }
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
  const client = session || prisma;
  const where = { id: coupon.id, active: true };
  if (coupon.usageLimit) {
    where.usedCount = { lt: coupon.usageLimit };
  }
  const updated = await client.coupon.updateMany({
    where,
    data: { usedCount: { increment: 1 } },
  });
  if (updated.count !== 1) {
    throw couponError('This coupon has reached its usage limit.', 409);
  }
  return client.coupon.findUnique({ where: { id: coupon.id } });
}

export async function releaseCouponUse({ cafeId, code }, session = null) {
  if (!code) return;
  const client = session || prisma;
  await client.coupon.updateMany({
    where: { cafeId: String(cafeId), code, usedCount: { gt: 0 } },
    data: { usedCount: { decrement: 1 } },
  });
}

function parseOptionalDate(raw, label) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw createAdminError(`${label} is not a valid date.`, 400);
  return d;
}

function parseOptionalAmount(raw, label, max) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const problem = amountProblem(raw, max, label);
  if (problem) throw createAdminError(problem, 400);
  return raw;
}

function parseUsageLimit(raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  if (!Number.isInteger(raw) || raw < 0 || raw > LIMITS.couponUses) {
    throw createAdminError(
      `The number of uses must be a whole number up to ${LIMITS.couponUses.toLocaleString('en-IN')}.`,
      400
    );
  }
  return raw;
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
    if (!Number.isInteger(body.value) || body.value < 1) {
      throw createAdminError('The discount must be more than zero.', 400);
    }
    target.value = body.value;
  }
  // Also when only the type changes: ₹200 off must not become 200%
  if (target.type === 'percent' && target.value > LIMITS.couponPercentBps) {
    throw createAdminError('A percent coupon cannot exceed 100%.', 400);
  }
  if (target.type === 'flat') {
    const problem = amountProblem(target.value, LIMITS.couponAmountPaise, 'The discount');
    if (problem) throw createAdminError(problem, 400);
  }
  if (body.description !== undefined) target.description = String(body.description || '').trim().slice(0, 140);
  const maxDiscount = parseOptionalAmount(
    body.maxDiscountPaise,
    'The largest discount',
    LIMITS.couponAmountPaise
  );
  if (maxDiscount !== undefined) target.maxDiscountPaise = maxDiscount || null;
  const minOrder = parseOptionalAmount(
    body.minOrderPaise,
    'The smallest order',
    LIMITS.couponMinOrderPaise
  );
  if (minOrder !== undefined) target.minOrderPaise = minOrder || 0;
  const usageLimit = parseUsageLimit(body.usageLimit);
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
  const coupons = await prisma.coupon.findMany({
    where: { cafeId: toObjectId(cafeId, 'cafeId') },
    orderBy: { createdAt: 'desc' },
  });
  return { coupons: coupons.map(formatCoupon) };
}

export async function createAdminCoupon({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const data = { cafeId: cafeUuid };
  applyCouponFields(data, body, { isCreate: true });
  let created;
  try {
    created = await prisma.coupon.create({ data });
  } catch (err) {
    if (isUniqueViolation(err)) throw createAdminError(`Coupon code "${data.code}" already exists.`, 409);
    throw err;
  }
  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.coupon.created',
    event: `Created coupon ${created.code}`,
  });
  return { coupon: formatCoupon(created) };
}

export async function updateAdminCoupon({ cafeId, workspaceName, user, couponId, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const couponUuid = toObjectId(couponId, 'couponId');
  const coupon = await prisma.coupon.findFirst({ where: { id: couponUuid, cafeId: cafeUuid } });
  if (!coupon) throw createAdminError('Coupon not found.', 404);

  const patch = {
    type: coupon.type,
    value: coupon.value,
    startsAt: coupon.startsAt,
    endsAt: coupon.endsAt,
  };
  applyCouponFields(patch, body, { isCreate: false });

  let updated;
  try {
    updated = await prisma.coupon.update({ where: { id: coupon.id }, data: patch });
  } catch (err) {
    if (isUniqueViolation(err)) throw createAdminError(`Coupon code "${patch.code || coupon.code}" already exists.`, 409);
    throw err;
  }
  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.coupon.updated',
    event: `Updated coupon ${updated.code}`,
  });
  return { coupon: formatCoupon(updated) };
}

export async function deleteAdminCoupon({ cafeId, workspaceName, user, couponId }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const couponUuid = toObjectId(couponId, 'couponId');
  const existing = await prisma.coupon.findFirst({ where: { id: couponUuid, cafeId: cafeUuid } });
  if (!existing) throw createAdminError('Coupon not found.', 404);

  await prisma.coupon.delete({ where: { id: existing.id } });
  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName,
    user,
    action: 'admin.coupon.deleted',
    event: `Deleted coupon ${existing.code}`,
  });
  return { deletedId: existing.id };
}

export async function listPublicOffers(cafeId, now = new Date()) {
  const coupons = await prisma.coupon.findMany({
    where: {
      cafeId: String(cafeId),
      active: true,
      showToGuests: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  return coupons
    .filter((c) => !c.usageLimit || c.usedCount < c.usageLimit)
    .map((c) => ({
      code: c.code,
      label: describeCouponOffer(c),
      description: c.description || '',
      minOrderPaise: c.minOrderPaise || 0,
    }));
}
