import {
  refreshTableBillPayments,
  startTableBillPayment,
  verifyTableBillPayment,
} from '../services/billPaymentService.js';
import { getPaymentOptions } from '../utils/paymentOptions.js';
import mongoose from 'mongoose';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { AssistanceRequest, ASSISTANCE_REQUEST_TYPES } from '../models/AssistanceRequest.js';
import { Table } from '../models/Table.js';
import {
  extractQrToken,
  getCafeOpenState,
  resolveCafeBySlug,
  resolveTableByQrToken,
} from '../services/qrService.js';
import {
  createPublicOrder,
  formatPublicOrderSummary,
  getTableBill,
  verifyCustomerOrderTracking,
  getParticipantSessionView,
} from '../services/orderService.js';
import { formatSessionForGuest, joinTableSession } from '../services/tableSessionService.js';
import {
  createRazorpayOrderForCustomer,
  verifyRazorpayCheckoutPayment,
} from '../services/paymentService.js';
import {
  cancelCustomerOrder,
  refreshCustomerPayment,
  switchOrderToCounter,
} from '../services/orderLifecycleService.js';
import { submitOrderFeedback } from '../services/feedbackService.js';
import { getEstimatedWaitMinutes } from '../services/waitTimeService.js';
import { Feedback } from '../models/Feedback.js';
import { emitAssistanceCreated } from '../socket/socketEvents.js';
import { formatBranding, getPublicAsset } from '../services/brandingService.js';
import { describeCouponOffer, listPublicOffers, resolveApplicableCoupon } from '../services/couponService.js';
import {
  getLoyaltyConfig,
  maxRedeemablePoints,
  requestLoyaltyCode,
  verifyLoyaltyCode,
} from '../services/loyaltyService.js';
import { isMessagingConfigured } from '../services/notificationService.js';
import { getEnv } from '../config/env.js';
import { claimOrderUpiPayment, claimTableBillUpiPayment } from '../services/upiPaymentService.js';
import { canTakeGuestOrders } from '../services/subscription/subscriptionAccessService.js';

/** Open state for guests. A cafe whose subscription ended shows its menu but takes no orders. */
async function getGuestOpenState(cafe) {
  const state = getCafeOpenState(cafe);
  if (await canTakeGuestOrders(cafe._id)) return state;
  return { ...state, isOpen: false, acceptingOrders: false, canOrder: false };
}

/** Which guest features the cafe has switched on (shared by welcome + menu). */
function formatGuestFeatures(cafe) {
  const loyalty = getLoyaltyConfig(cafe);
  const devMode = getEnv().nodeEnv !== 'production';
  return {
    branding: formatBranding(cafe),
    loyalty: loyalty.enabled
      ? {
          enabled: true,
          pointsPer100Rupees: loyalty.pointsPer100Rupees,
          minRedeemPoints: loyalty.minRedeemPoints,
          maxRedeemPercent: loyalty.maxRedeemPercent,
        }
      : { enabled: false },
    messaging: {
      whatsapp: Boolean(cafe.notifications?.whatsappEnabled) && (isMessagingConfigured('whatsapp') || devMode),
      sms: Boolean(cafe.notifications?.smsEnabled) && (isMessagingConfigured('sms') || devMode),
    },
  };
}

function createHttpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function formatPublicMenuItem(item, categoryMap) {
  const cat = categoryMap.get(item.categoryId.toString());
  return {
    id: item._id.toString(),
    slug: item.slug,
    categoryId: item.categoryId.toString(),
    categorySlug: cat?.slug || '',
    categoryName: cat?.name || '',
    name: item.name,
    description: item.description || '',
    fullDescription: item.fullDescription || item.description || '',
    pricePaise: item.pricePaise,
    imageUrl: item.imageUrl || '',
    availability: item.availability,
    // Only a "few left" hint is shared with guests, not exact stock
    lowStock: Number.isInteger(item.stockQuantity) && item.stockQuantity > 0 && item.stockQuantity <= 5
      ? item.stockQuantity
      : null,
    isPopular: Boolean(item.isPopular),
    dietType: item.dietType || '',
    badges: (item.badges || []).map((b) => ({ label: b.label, tone: b.tone })),
    addOns: (item.addOns || []).map((a) => ({
      id: a.id,
      label: a.label,
      pricePaise: a.pricePaise,
    })),
  };
}

/**
 * GET /api/public/:cafeSlug/welcome?token=...
 */
export async function getWelcome(req, res, next) {
  try {
    const rawQrToken = extractQrToken(req);
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, rawQrToken, {
      requestedTableNumber: req.query?.table,
    });

    // Independent lookups run together: one round trip of waiting instead of two
    const [openState] = await Promise.all([
      getGuestOpenState(cafe),
      Table.updateOne({ _id: table._id, cafeId: cafe._id }, { $inc: { 'qrConfig.scansToday': 1 } }),
    ]);

    return res.status(200).json({
      ok: true,
      data: {
        cafe: {
          name: cafe.name,
          slug: cafe.slug,
          location: cafe.location || '',
          address: cafe.address || '',
          openState,
          welcomeMessage: {
            headline: 'Good food. Great moments.',
            subtitle:
              'Seasonal plates, thoughtfully brewed coffee, and something sweet. Made fresh, just for you.',
          },
          wifi: cafe.wifiName
            ? { enabled: true, networkName: cafe.wifiName }
            : { enabled: false, networkName: null },
          orderingPreferences: {
            acceptNewOrders: cafe.preferences?.acceptNewOrders !== false,
            tableService: cafe.preferences?.tableService !== false,
            guestCheckout: cafe.preferences?.guestCheckout !== false,
            requireCustomerDetails: Boolean(cafe.preferences?.requireCustomerDetails),
            payBeforeCooking: cafe.preferences?.payBeforeCooking === true,
            paymentMethods: getPaymentOptions(cafe).methods,
            // The cafe's own UPI ID when direct UPI payment is on (null otherwise)
            upi: getPaymentOptions(cafe).upi,
            taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
          },
          seasonalPromo: cafe.seasonalPromo?.title ? cafe.seasonalPromo : null,
          ...formatGuestFeatures(cafe),
        },
        table: {
          number: table.number,
          label: `Table ${table.number}`,
          seats: table.seats,
          area: table.area,
          // Lets a shared phone forget orders and details from the previous guests
          sittingStartedAt: table.sittingStartedAt || null,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/public/:cafeSlug/menu
 */
export async function getPublicMenu(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);

    // Everything below depends only on the cafe, so it is fetched in parallel: with a remote
    // database each sequential query adds a full network round trip to the page load.
    const [categories, allItems, openState, estimatedWaitMinutes, offers] = await Promise.all([
      Category.find({ cafeId: cafe._id, visibility: 'Published' })
        .sort({ displayOrder: 1, name: 1 })
        .lean(),
      MenuItem.find({ cafeId: cafe._id }).sort({ isPopular: -1, name: 1 }).lean(),
      getGuestOpenState(cafe),
      getEstimatedWaitMinutes(cafe._id),
      listPublicOffers(cafe._id),
    ]);

    const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));
    // Items of hidden categories stay hidden
    const menuItems = allItems.filter((item) => categoryMap.has(item.categoryId.toString()));

    return res.status(200).json({
      ok: true,
      data: {
        cafe: {
          name: cafe.name,
          slug: cafe.slug,
          openState,
          taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
          tableService: cafe.preferences?.tableService !== false,
          estimatedWaitMinutes,
          ...formatGuestFeatures(cafe),
        },
        offers,
        seasonalPromo: cafe.seasonalPromo?.title ? cafe.seasonalPromo : null,
        categories: categories.map((c) => ({
          id: c._id.toString(),
          name: c.name,
          slug: c.slug,
          displayOrder: c.displayOrder,
        })),
        items: menuItems.map((item) => formatPublicMenuItem(item, categoryMap)),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/public/:cafeSlug/menu/:itemId
 */
export async function getPublicMenuItem(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const rawItemId = String(req.params.itemId || '').trim();

    if (!rawItemId) {
      return next(createHttpError('Menu item not found.', 404));
    }

    const filter = mongoose.Types.ObjectId.isValid(rawItemId)
      ? { cafeId: cafe._id, _id: rawItemId }
      : { cafeId: cafe._id, slug: rawItemId.toLowerCase() };

    const item = await MenuItem.findOne(filter);
    if (!item) {
      return next(createHttpError('Menu item not found.', 404));
    }

    const category = await Category.findOne({
      _id: item.categoryId,
      cafeId: cafe._id,
      visibility: 'Published',
    });

    if (!category) {
      return next(createHttpError('Menu item not found.', 404));
    }

    const categoryMap = new Map([[category._id.toString(), category]]);

    return res.status(200).json({
      ok: true,
      data: {
        item: formatPublicMenuItem(item, categoryMap),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/public/:cafeSlug/orders
 */
/**
 * The guest's table-session credential. Sent only in the X-Table-Participant header (never in the
 * URL, where it would end up in logs and browser history).
 */
export function extractParticipantToken(req) {
  const raw = req.headers?.['x-table-participant'];
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * POST /api/public/:cafeSlug/table-session/join
 * Joins (or starts) the table's session. A new phone gets its participant token once, here.
 */
export async function joinTableSessionHandler(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req), {
      requestedTableNumber: req.body?.tableNumber,
    });
    const result = await joinTableSession({
      cafe,
      table,
      rawParticipantToken: extractParticipantToken(req),
      displayName: req.body?.displayName,
    });
    return res.status(result.rejoined ? 200 : 201).json({
      ok: true,
      data: {
        session: formatSessionForGuest(result.session, result.participant),
        rejoined: result.rejoined,
        // Only on first join; the phone keeps it and sends it in X-Table-Participant
        ...(result.participantToken ? { participantToken: result.participantToken } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/public/:cafeSlug/table-session
 * The guest's own view of the session and their own orders (with tracking tokens).
 */
export async function getTableSessionHandler(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const data = await getParticipantSessionView({
      cafe,
      table,
      rawParticipantToken: extractParticipantToken(req),
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function placePublicOrder(req, res, next) {
  try {
    const rawQrToken = extractQrToken(req);
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, rawQrToken, {
      requestedTableNumber: req.body?.tableNumber,
    });

    const result = await createPublicOrder({
      cafe,
      table,
      payload: req.body,
      participantToken: extractParticipantToken(req),
    });

    return res.status(result.created ? 201 : 200).json({
      ok: true,
      idempotentReplay: result.idempotentReplay,
      data: {
        order: result.order,
        trackingToken: result.trackingToken,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/** Wraps an action the customer performs on their own order using the tracking token. */
function customerOrderAction(run) {
  return async (req, res, next) => {
    try {
      const data = await run({
        cafeSlug: req.params.cafeSlug,
        orderNumber: req.params.orderNumber,
        rawTrackingToken: extractBearerToken(req.headers?.authorization),
        payload: req.body,
        gatewayOptions: req.app.locals.gatewayOptions,
      });
      return res.status(200).json({ ok: true, data });
    } catch (err) {
      return next(err);
    }
  };
}

export const refreshOrderPayment = customerOrderAction(refreshCustomerPayment);
export const switchToCounterPayment = customerOrderAction(switchOrderToCounter);
export const claimOrderUpi = customerOrderAction(claimOrderUpiPayment);

/**
 * POST /api/public/:cafeSlug/bill/upi: the guest paid the whole table bill to the cafe's UPI ID
 * and gives the UPI reference number for staff to check.
 */
export async function postTableBillUpi(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const upiPayment = await claimTableBillUpiPayment({ cafe, table, payload: req.body });
    const bill = await getTableBill({ cafe, table });
    return res.status(201).json({ ok: true, data: { upiPayment, bill } });
  } catch (err) {
    return next(err);
  }
}
export const cancelOrder = customerOrderAction(cancelCustomerOrder);
export const submitFeedback = customerOrderAction(submitOrderFeedback);

export function extractBearerToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return '';
  const [scheme, ...rest] = authHeader.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || rest.length !== 1) {
    return '';
  }
  return rest[0] || '';
}

/**
 * GET /api/public/:cafeSlug/orders/:orderNumber
 * Reads tracking token strictly from Authorization: Bearer <trackingToken>.
 */
export async function trackPublicOrder(req, res, next) {
  try {
    const rawTrackingToken = extractBearerToken(req.headers?.authorization);
    const { cafe, order } = await verifyCustomerOrderTracking({
      cafeSlug: req.params.cafeSlug,
      orderNumber: req.params.orderNumber,
      rawTrackingToken,
    });

    return res.status(200).json({
      ok: true,
      data: {
        order: {
          ...formatPublicOrderSummary(order, cafe),
          estimatedWaitMinutes: await getEstimatedWaitMinutes(cafe._id),
          feedbackSubmitted: Boolean(await Feedback.exists({ orderId: order._id })),
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/public/:cafeSlug/bill
 * The table's running bill for pay-after-meal dining. Authorized by the table QR token.
 */
export async function getPublicTableBill(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const bill = await getTableBill({ cafe, table });
    return res.status(200).json({ ok: true, data: { bill } });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/public/:cafeSlug/bill/payment: one online payment for the whole table bill
 */
export async function postTableBillPayment(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const checkout = await startTableBillPayment({ cafe, table, ...req.app.locals.gatewayOptions });
    return res.status(201).json({ ok: true, data: checkout });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/public/:cafeSlug/bill/payment/verify
 */
export async function postVerifyTableBillPayment(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const result = await verifyTableBillPayment({
      cafe,
      table,
      payload: req.body,
      ...req.app.locals.gatewayOptions,
    });
    const bill = await getTableBill({ cafe, table });
    return res.status(200).json({ ok: true, data: { ...result, bill } });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/public/:cafeSlug/bill/payment/refresh: picks up a payment the browser lost
 */
export async function postRefreshTableBillPayment(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const changed = await refreshTableBillPayments({ cafe, table, ...req.app.locals.gatewayOptions });
    const bill = await getTableBill({ cafe, table });
    return res.status(200).json({ ok: true, data: { changed, bill } });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/public/:cafeSlug/assistance
 */
export async function requestAssistance(req, res, next) {
  try {
    const rawQrToken = extractQrToken(req);
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, rawQrToken, {
      requestedTableNumber: req.body?.tableNumber,
    });

    if (cafe.preferences?.tableService === false) {
      return next(createHttpError('Table service assistance is currently disabled.', 403));
    }

    const requestType =
      req.body?.requestType === undefined || req.body?.requestType === null
        ? 'waiter_assistance'
        : String(req.body.requestType).trim();

    if (!ASSISTANCE_REQUEST_TYPES.includes(requestType)) {
      return next(
        createHttpError(
          `Invalid requestType. Allowed values: ${ASSISTANCE_REQUEST_TYPES.join(', ')}.`,
          400
        )
      );
    }

    const message =
      typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 120) : '';

    // One pending request per table *per type* (e.g. "water" and "bill" can coexist)
    const existingPending = await AssistanceRequest.findOne({
      cafeId: cafe._id,
      tableId: table._id,
      requestType,
      status: 'pending',
    });

    if (existingPending) {
      return next(
        createHttpError('A waiter assistance request is already pending for this table.', 409)
      );
    }

    const created = await AssistanceRequest.create({
      cafeId: cafe._id,
      tableId: table._id,
      tableNumber: table.number,
      requestType,
      message,
      status: 'pending',
    });

    emitAssistanceCreated({ cafeId: cafe._id, request: created });

    return res.status(201).json({
      ok: true,
      message: 'A waiter has been notified for your table.',
      data: {
        request: {
          id: created._id.toString(),
          tableNumber: created.tableNumber,
          requestType: created.requestType,
          status: created.status,
          createdAt: created.createdAt,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/public/:cafeSlug/orders/:orderNumber/payment/razorpay
 */
export function createRazorpayOrderHandler({ razorpayGateway = null, razorpayConfig = {} } = {}) {
  return async function handleCreateRazorpayOrder(req, res, next) {
    try {
      const rawTrackingToken = extractBearerToken(req.headers?.authorization);
      const result = await createRazorpayOrderForCustomer({
        cafeSlug: req.params.cafeSlug,
        orderNumber: req.params.orderNumber,
        rawTrackingToken,
        razorpayGateway,
        razorpayConfig,
      });

      return res.status(result.reused ? 200 : 201).json({
        ok: true,
        data: result.data,
      });
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * POST /api/public/:cafeSlug/orders/:orderNumber/payment/verify
 */
export function verifyRazorpayPaymentHandler({ razorpayGateway = null, razorpayConfig = {} } = {}) {
  return async function handleVerifyRazorpayPayment(req, res, next) {
    try {
      const rawTrackingToken = extractBearerToken(req.headers?.authorization);
      const result = await verifyRazorpayCheckoutPayment({
        cafeSlug: req.params.cafeSlug,
        orderNumber: req.params.orderNumber,
        rawTrackingToken,
        payload: req.body,
        razorpayGateway,
        razorpayConfig,
      });

      return res.status(200).json({
        ok: true,
        alreadyVerified: result.alreadyVerified,
        data: result.data,
      });
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * POST /api/public/:cafeSlug/coupons/validate  { code, subtotalPaise }
 * Preview only: the order endpoint recalculates the discount from server prices.
 */
export async function validateCoupon(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const subtotalPaise = Number(req.body?.subtotalPaise);
    if (!Number.isInteger(subtotalPaise) || subtotalPaise < 0) {
      return next(createHttpError('subtotalPaise must be a whole number.', 400));
    }
    const { coupon, discountPaise } = await resolveApplicableCoupon({
      cafeId: cafe._id,
      code: req.body?.code,
      subtotalPaise,
    });
    return res.status(200).json({
      ok: true,
      data: {
        code: coupon.code,
        label: describeCouponOffer(coupon),
        description: coupon.description || '',
        discountPaise,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/** POST /api/public/:cafeSlug/loyalty/request-code  { phone, channel } */
export async function requestLoyaltyCodeHandler(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const data = await requestLoyaltyCode({ cafe, phone: req.body?.phone, channel: req.body?.channel });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

/** POST /api/public/:cafeSlug/loyalty/verify  { phone, code, payablePaise? } */
export async function verifyLoyaltyCodeHandler(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const data = await verifyLoyaltyCode({ cafe, phone: req.body?.phone, code: req.body?.code });
    const payable = Number(req.body?.payablePaise);
    if (Number.isInteger(payable) && payable > 0) {
      data.maxPointsForThisBill = maxRedeemablePoints(payable, cafe, data.pointsBalance);
    }
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

/** GET /api/assets/:assetId — uploaded menu photos & logos (public, long-cached). */
export async function serveAsset(req, res, next) {
  try {
    const asset = await getPublicAsset(req.params.assetId);
    if (!asset) return next(createHttpError('Image not found.', 404));
    res.set({
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.data.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: `"${asset.sha256}"`,
      // The customer app may live on another origin than the API
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    if (req.headers['if-none-match'] === `"${asset.sha256}"`) return res.status(304).end();
    return res.status(200).send(asset.data);
  } catch (err) {
    return next(err);
  }
}
