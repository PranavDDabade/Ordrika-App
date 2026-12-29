import { prisma } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { ASSISTANCE_REQUEST_TYPES } from '../models/AssistanceRequest.js';
import {
  refreshTableBillPayments,
  startTableBillPayment,
  verifyTableBillPayment,
} from '../services/billPaymentService.js';
import { getPaymentOptions } from '../utils/paymentOptions.js';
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
import {
  formatSessionForGuest,
  joinTableSession,
  recoverGroup,
  resolveParticipant,
  sessionEndedError,
} from '../services/tableSessionService.js';
import { createGroupInvite } from '../services/groupInviteService.js';
import {
  createRazorpayOrderForCustomer,
  verifyRazorpayCheckoutPayment,
} from '../services/paymentService.js';
import {
  cancelCustomerOrder,
  refreshCustomerPayment,
  switchOrderToCounter,
} from '../services/orderLifecycleService.js';
import { formatMenuItem, getPublishedMenu } from '../services/menuService.js';
import { hasRatedOrder, submitOrderFeedback } from '../services/feedbackService.js';
import { getOrderDocuments, sellerFields } from '../services/taxInvoiceService.js';
import { getEstimatedWaitMinutes } from '../services/waitTimeService.js';
import { emitAssistanceCreated } from '../socket/socketEvents.js';
import { formatBranding, getPublicAsset } from '../services/brandingService.js';
import { describeCouponOffer, listPublicOffers, resolveApplicableCoupon } from '../services/couponService.js';
import {
  getLoyaltyConfig,
  maxRedeemablePoints,
  requestLoyaltyCode,
  verifyLoyaltyCode,
} from '../services/loyaltyService.js';
import { canMessageGuests } from '../services/notificationService.js';
import { getEnv } from '../config/env.js';
import { claimOrderUpiPayment, claimTableBillUpiPayment } from '../services/upiPaymentService.js';
import { canTakeGuestOrders } from '../services/subscription/subscriptionAccessService.js';

async function getGuestOpenState(cafe) {
  const state = getCafeOpenState(cafe);
  if (await canTakeGuestOrders(cafe.id || cafe._id)) return state;
  return { ...state, isOpen: false, acceptingOrders: false, canOrder: false };
}

async function formatGuestFeatures(cafe) {
  const loyalty = getLoyaltyConfig(cafe);
  const { nodeEnv, whatsappMessages } = getEnv();
  const devMode = nodeEnv !== 'production';
  const offers = async (channel) =>
    Boolean(cafe.notifications?.[`${channel}Enabled`]) &&
    (devMode || (await canMessageGuests({ cafeId: cafe.id, channel })));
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
      whatsapp: whatsappMessages && (await offers('whatsapp')),
      sms: await offers('sms'),
    },
  };
}

function createHttpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export async function getWelcome(req, res, next) {
  try {
    const rawQrToken = extractQrToken(req);
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, rawQrToken, {
      requestedTableNumber: req.query?.table,
    });

    const qrConfig = {
      ...(table.qrConfig || {}),
      scansToday: Number(table.qrConfig?.scansToday || 0) + 1,
    };

    const [openState] = await Promise.all([
      getGuestOpenState(cafe),
      prisma.table.update({
        where: { id: table.id },
        data: { qrConfig },
      }),
    ]);

    return res.status(200).json({
      ok: true,
      data: {
        cafe: {
          name: cafe.name,
          slug: cafe.slug,
          location: cafe.location || '',
          address: cafe.address || '',
          phone: cafe.phone || '',
          gstin: cafe.gstin || '',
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
            upi: getPaymentOptions(cafe).upi,
            taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
          },
          seasonalPromo: cafe.seasonalPromo?.title ? cafe.seasonalPromo : null,
          ...(await formatGuestFeatures(cafe)),
        },
        table: {
          number: table.number,
          label: `Table ${table.number}`,
          seats: table.seats,
          area: table.area,
          sittingStartedAt: table.sittingStartedAt || null,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicMenu(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);

    const [menu, openState, estimatedWaitMinutes, offers] = await Promise.all([
      getPublishedMenu(cafe.id),
      getGuestOpenState(cafe),
      getEstimatedWaitMinutes(cafe.id),
      listPublicOffers(cafe.id),
    ]);

    return res.status(200).json({
      ok: true,
      data: {
        cafe: {
          name: cafe.name,
          slug: cafe.slug,
          location: cafe.location || '',
          address: cafe.address || '',
          phone: cafe.phone || '',
          gstin: cafe.gstin || '',
          openState,
          taxRateBps: Number.isInteger(cafe.taxRateBps) ? cafe.taxRateBps : 0,
          tableService: cafe.preferences?.tableService !== false,
          estimatedWaitMinutes,
          ...(await formatGuestFeatures(cafe)),
        },
        offers,
        seasonalPromo: cafe.seasonalPromo?.title ? cafe.seasonalPromo : null,
        ...menu,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicMenuItem(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const rawItemId = String(req.params.itemId || '').trim();

    if (!rawItemId) {
      return next(createHttpError('Menu item not found.', 404));
    }

    const where = isValidId(rawItemId)
      ? { cafeId: cafe.id, id: rawItemId }
      : { cafeId: cafe.id, slug: rawItemId.toLowerCase() };

    const item = await prisma.menuItem.findFirst({ where });
    if (!item) {
      return next(createHttpError('Menu item not found.', 404));
    }

    const category = await prisma.category.findFirst({
      where: {
        id: item.categoryId,
        cafeId: cafe.id,
        visibility: 'Published',
      },
    });

    if (!category) {
      return next(createHttpError('Menu item not found.', 404));
    }

    const categoryMap = new Map([[String(category.id), category]]);

    return res.status(200).json({
      ok: true,
      data: {
        item: formatMenuItem(item, categoryMap),
      },
    });
  } catch (err) {
    return next(err);
  }
}

export function extractParticipantToken(req) {
  const raw = req.headers?.['x-table-participant'];
  return typeof raw === 'string' ? raw.trim() : '';
}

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
      mode: req.body?.mode,
      joinCode: req.body?.joinCode,
      inviteToken: req.body?.inviteToken,
      partyName: req.body?.partyName,
      kind: req.body?.kind,
    });
    return res.status(result.rejoined ? 200 : 201).json({
      ok: true,
      data: {
        session: formatSessionForGuest(result.session, result.participant, result.billingParty),
        rejoined: result.rejoined,
        ...(result.participantToken ? { participantToken: result.participantToken } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/** Opens an earlier group on this phone with the group's access code. */
export async function recoverGroupHandler(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const result = await recoverGroup({ cafe, table, accessCode: req.body?.accessCode });
    return res.status(201).json({
      ok: true,
      data: {
        session: formatSessionForGuest(result.session, result.participant, result.billingParty),
        participantToken: result.participantToken,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function createGroupInviteHandler(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const invite = await createGroupInvite({
      cafe,
      table,
      rawParticipantToken: extractParticipantToken(req),
      replace: req.body?.replace === true,
    });
    return res.status(201).json({ ok: true, data: invite });
  } catch (err) {
    return next(err);
  }
}

export async function manageBillingPartyHandler(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req), {
      requestedTableNumber: req.body?.tableNumber,
    });
    const result = await joinTableSession({
      cafe,
      table,
      rawParticipantToken: extractParticipantToken(req),
      displayName: req.body?.displayName,
      mode: req.body?.joinCode ? 'join_group' : 'new_bill',
      joinCode: req.body?.joinCode,
      partyName: req.body?.partyName,
      kind: req.body?.kind,
    });
    return res.status(result.rejoined ? 200 : 201).json({
      ok: true,
      data: {
        session: formatSessionForGuest(result.session, result.participant, result.billingParty),
        rejoined: result.rejoined,
        ...(result.participantToken ? { participantToken: result.participantToken } : {}),
      },
    });
  } catch (err) {
    return next(err);
  }
}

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

function customerOrderAction(run) {
  return async (req, res, next) => {
    try {
      const data = await run({
        cafeSlug: req.params.cafeSlug,
        orderNumber: req.params.orderNumber,
        rawTrackingToken: extractBearerToken(req.headers?.authorization),
        rawParticipantToken: extractParticipantToken(req),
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

async function resolveOptionalParticipantBillingParty(req, cafe, table) {
  const rawToken = extractParticipantToken(req);
  if (!rawToken) return { billingParty: null };
  const { session, participant } = await resolveParticipant({ cafe, table, rawParticipantToken: rawToken });
  if (!session || !participant) throw sessionEndedError();
  return { billingParty: participant.billingParty || null };
}

export async function postTableBillUpi(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const { billingParty } = await resolveOptionalParticipantBillingParty(req, cafe, table);
    const upiPayment = await claimTableBillUpiPayment({ cafe, table, billingParty, payload: req.body });
    const bill = await getTableBill({ cafe, table, billingParty });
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

export async function trackPublicOrder(req, res, next) {
  try {
    const rawTrackingToken = extractBearerToken(req.headers?.authorization);
    const { cafe, order } = await verifyCustomerOrderTracking({
      cafeSlug: req.params.cafeSlug,
      orderNumber: req.params.orderNumber,
      rawTrackingToken,
    });

    const [estimatedWaitMinutes, feedbackSubmitted, documents] = await Promise.all([
      getEstimatedWaitMinutes(cafe.id),
      hasRatedOrder(order, extractParticipantToken(req)),
      getOrderDocuments(order),
    ]);

    return res.status(200).json({
      ok: true,
      data: {
        order: {
          ...formatPublicOrderSummary(order, cafe),
          ...sellerFields(documents.invoice),
          invoiceNumber: documents.invoiceNumber,
          invoicedAt: documents.invoice?.issuedAt || null,
          estimatedWaitMinutes,
          feedbackSubmitted,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function getPublicTableBill(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const { billingParty } = await resolveOptionalParticipantBillingParty(req, cafe, table);
    const bill = await getTableBill({ cafe, table, billingParty });
    return res.status(200).json({ ok: true, data: { bill } });
  } catch (err) {
    return next(err);
  }
}

export async function postTableBillPayment(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const { billingParty } = await resolveOptionalParticipantBillingParty(req, cafe, table);
    const checkout = await startTableBillPayment({
      cafe,
      table,
      billingParty,
      ...req.app.locals.gatewayOptions,
    });
    return res.status(201).json({ ok: true, data: checkout });
  } catch (err) {
    return next(err);
  }
}

export async function postVerifyTableBillPayment(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const { billingParty } = await resolveOptionalParticipantBillingParty(req, cafe, table);
    const result = await verifyTableBillPayment({
      cafe,
      table,
      payload: req.body,
      ...req.app.locals.gatewayOptions,
    });
    const refreshedParty = billingParty
      ? await prisma.billingParty.findUnique({ where: { id: billingParty.id } })
      : null;
    const bill = await getTableBill({ cafe, table, billingParty: refreshedParty || billingParty });
    return res.status(200).json({ ok: true, data: { ...result, bill } });
  } catch (err) {
    return next(err);
  }
}

export async function postRefreshTableBillPayment(req, res, next) {
  try {
    const { cafe, table } = await resolveTableByQrToken(req.params.cafeSlug, extractQrToken(req));
    const { billingParty } = await resolveOptionalParticipantBillingParty(req, cafe, table);
    const changed = await refreshTableBillPayments({
      cafe,
      table,
      billingParty,
      ...req.app.locals.gatewayOptions,
    });
    const refreshedParty = billingParty
      ? await prisma.billingParty.findUnique({ where: { id: billingParty.id } })
      : null;
    const bill = await getTableBill({ cafe, table, billingParty: refreshedParty || billingParty });
    return res.status(200).json({ ok: true, data: { changed, bill } });
  } catch (err) {
    return next(err);
  }
}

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

    // Each group at the table has its own calls. A phone that is in no open session can still call.
    const { participant } = await resolveParticipant({
      cafe,
      table,
      rawParticipantToken: extractParticipantToken(req),
    });
    const billingPartyId = participant?.billingPartyId || null;

    const existingPending = await prisma.assistanceRequest.findFirst({
      where: {
        cafeId: cafe.id,
        tableId: table.id,
        billingPartyId,
        requestType,
        status: 'pending',
      },
      select: { id: true },
    });

    if (existingPending) {
      return next(
        createHttpError('A waiter assistance request is already pending for this table.', 409)
      );
    }

    const created = await prisma.assistanceRequest.create({
      data: {
        cafeId: cafe.id,
        tableId: table.id,
        tableNumber: table.number,
        billingPartyId,
        requestType,
        message,
        status: 'pending',
      },
    });

    emitAssistanceCreated({ cafeId: cafe.id, request: created });

    return res.status(201).json({
      ok: true,
      message: 'A waiter has been notified for your table.',
      data: {
        request: {
          id: created.id,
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

export async function validateCoupon(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const subtotalPaise = Number(req.body?.subtotalPaise);
    if (!Number.isInteger(subtotalPaise) || subtotalPaise < 0) {
      return next(createHttpError('subtotalPaise must be a whole number.', 400));
    }
    const { coupon, discountPaise } = await resolveApplicableCoupon({
      cafeId: cafe.id,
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

export async function requestLoyaltyCodeHandler(req, res, next) {
  try {
    const cafe = await resolveCafeBySlug(req.params.cafeSlug);
    const data = await requestLoyaltyCode({ cafe, phone: req.body?.phone, channel: req.body?.channel });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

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

export async function serveAsset(req, res, next) {
  try {
    const asset = await getPublicAsset(req.params.assetId);
    if (!asset) return next(createHttpError('Image not found.', 404));
    res.set({
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.data.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: `"${asset.sha256}"`,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    if (req.headers['if-none-match'] === `"${asset.sha256}"`) return res.status(304).end();
    return res.status(200).send(asset.data);
  } catch (err) {
    return next(err);
  }
}
