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
} from '../services/orderService.js';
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

    await Table.updateOne(
      { _id: table._id, cafeId: cafe._id },
      { $inc: { 'qrConfig.scansToday': 1 } }
    );

    return res.status(200).json({
      ok: true,
      data: {
        cafe: {
          name: cafe.name,
          slug: cafe.slug,
          location: cafe.location || '',
          address: cafe.address || '',
          openState: getCafeOpenState(cafe),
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
            taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
          },
          seasonalPromo: cafe.seasonalPromo?.title ? cafe.seasonalPromo : null,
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

    const categories = await Category.find({
      cafeId: cafe._id,
      visibility: 'Published',
    }).sort({ displayOrder: 1, name: 1 });

    const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));
    const categoryIds = categories.map((c) => c._id);

    const menuItems =
      categoryIds.length > 0
        ? await MenuItem.find({
            cafeId: cafe._id,
            categoryId: { $in: categoryIds },
          }).sort({ isPopular: -1, name: 1 })
        : [];

    return res.status(200).json({
      ok: true,
      data: {
        cafe: {
          name: cafe.name,
          slug: cafe.slug,
          openState: getCafeOpenState(cafe),
          taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
          tableService: cafe.preferences?.tableService !== false,
          estimatedWaitMinutes: await getEstimatedWaitMinutes(cafe._id),
        },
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
