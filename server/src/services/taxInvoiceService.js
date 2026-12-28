import { prisma, withTransaction } from '../config/db.js';
import { getNextSequence } from '../models/Counter.js';
import { getDateBoundsInTimezone, resolveIanaTimezone } from '../utils/timezone.js';
import { csvRow, formatLocalDate } from './admin/reportExportService.js';
import { createAdminError, recordAdminAudit, toObjectId } from './admin/adminHelpers.js';

/**
 * GST tax invoices and credit notes for a cafe's orders.
 *
 * Off until the owner turns it on after checking with their accountant. Until then nothing CafeFlow
 * prints is called a tax invoice. Each order gets one invoice, numbered per cafe and Indian financial
 * year. An issued row is never changed: refunds and cancellations add a credit note.
 */
export const INVOICE_MODES = Object.freeze(['off', 'on_payment', 'on_completion']);

const PAID_STATUSES = ['Paid', 'Partially refunded'];
const CLOSED_STATUSES = ['cancelled', 'rejected'];
const PREFIX = { invoice: 'INV', credit_note: 'CN' };
const BATCH = 200;
// A refund or cancellation touches its order, so older ones were dealt with long ago
const CORRECTION_DAYS = 30;
const MAX_REGISTER_DAYS = 367;

const CAFE_FIELDS = {
  id: true,
  name: true,
  address: true,
  location: true,
  phone: true,
  gstin: true,
  timezone: true,
  taxRateBps: true,
  invoiceMode: true,
  invoiceSince: true,
};

/** The Indian financial year a moment falls in, for example "26-27" (April to March). */
export function financialYear(date, timezone) {
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: resolveIanaTimezone(timezone),
    year: 'numeric',
    month: '2-digit',
  })
    .format(date)
    .split('-')
    .map(Number);
  const start = month >= 4 ? year : year - 1;
  const short = (value) => String(value % 100).padStart(2, '0');
  return `${short(start)}-${short(start + 1)}`;
}

/** Orders that should have an invoice by now, given the cafe's setting. Null when it issues none. */
function dueOrdersWhere(cafe) {
  if (!cafe?.invoiceSince || !cafe.gstin || !['on_payment', 'on_completion'].includes(cafe.invoiceMode)) {
    return null;
  }
  return {
    cafeId: cafe.id,
    invoiceNumber: null,
    paymentStatus: { in: PAID_STATUSES },
    ...(cafe.invoiceMode === 'on_payment'
      ? { status: { notIn: CLOSED_STATUSES }, paidAt: { gte: cafe.invoiceSince } }
      : { status: 'completed', completedAt: { gte: cafe.invoiceSince } }),
  };
}

/** No guest name or phone: these records outlive a guest's request to be forgotten. */
function snapshotOrder(order, cafe) {
  const discountPaise = (order.discountPaise || 0) + (order.loyaltyDiscountPaise || 0);
  const taxablePaise = order.subtotalPaise - discountPaise;
  const cgstPaise = Math.floor(order.taxPaise / 2);
  const rate = cafe.taxRateBps || 0;
  return {
    seller: {
      name: cafe.name,
      address: cafe.address || cafe.location || '',
      phone: cafe.phone || '',
      gstin: cafe.gstin,
    },
    orderNumber: order.orderNumber,
    orderType: order.orderType,
    tableNumber: order.tableNumber || '',
    items: (order.items || []).map((item) => ({
      name: item.nameSnapshot,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      addOns: (item.selectedAddOns || []).map((a) => a.label),
      lineTotalPaise: item.lineTotalPaise,
    })),
    subtotalPaise: order.subtotalPaise,
    discountPaise,
    taxablePaise,
    // The cafe's rate may have changed since the order was placed
    taxRateBps: Math.round((taxablePaise * rate) / 10000) === order.taxPaise ? rate : null,
    taxPaise: order.taxPaise,
    cgstPaise,
    sgstPaise: order.taxPaise - cgstPaise,
    totalPaise: order.totalPaise,
  };
}

async function issueDocument(tx, { cafe, order, kind, amountPaise, taxPaise, dedupeKey, snapshot, ...links }) {
  const issuedAt = new Date();
  const year = financialYear(issuedAt, cafe.timezone);
  const sequence = await getNextSequence(cafe.id, `${kind}:${year}`, tx, 0);
  return tx.taxInvoice.create({
    data: {
      cafeId: cafe.id,
      orderId: order.id,
      kind,
      // GST allows at most 16 characters
      number: `${PREFIX[kind]}/${year}/${String(sequence).padStart(5, '0')}`,
      financialYear: year,
      sequence,
      amountPaise,
      taxPaise,
      dedupeKey,
      snapshot,
      issuedAt,
      ...links,
    },
  });
}

async function lockOrder(tx, orderId) {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
}

/** Issues one order's invoice if it is due and has none. Safe to call at the same time twice. */
async function issueInvoice(cafe, orderId) {
  return withTransaction(async (tx) => {
    await lockOrder(tx, orderId);
    // Read again: it may have been paid, cancelled or invoiced since
    const order = await tx.order.findFirst({ where: { ...dueOrdersWhere(cafe), id: orderId } });
    if (!order) return null;
    const document = await issueDocument(tx, {
      cafe,
      order,
      kind: 'invoice',
      amountPaise: order.totalPaise,
      taxPaise: order.taxPaise,
      dedupeKey: `invoice:${order.id}`,
      snapshot: snapshotOrder(order, cafe),
    });
    await tx.order.update({ where: { id: order.id }, data: { invoiceNumber: document.number } });
    return document;
  });
}

/**
 * Credit notes for everything that was taken back from an invoiced order: each refund that went
 * through, and what is left of a cancelled one.
 */
async function issueCreditNotes(cafe, orderId) {
  return withTransaction(async (tx) => {
    await lockOrder(tx, orderId);
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { refunds: { orderBy: { createdAt: 'asc' } }, taxInvoices: true },
    });
    const invoice = order.taxInvoices.find((d) => d.kind === 'invoice');
    if (!invoice) return [];

    const notes = order.taxInvoices.filter((d) => d.kind === 'credit_note');
    const issued = [];
    const add = async ({ amountPaise, dedupeKey, refundId = null, reason }) => {
      const sum = (field) => [...notes, ...issued].reduce((total, note) => total + note[field], 0);
      const leftPaise = invoice.amountPaise - sum('amountPaise');
      const amount = Math.min(amountPaise, leftPaise);
      if (amount <= 0) return;
      // The last note takes the rest, so the tax of all notes adds up to the invoice's
      const taxPaise =
        amount === leftPaise
          ? invoice.taxPaise - sum('taxPaise')
          : Math.round((amount * invoice.taxPaise) / invoice.amountPaise);
      issued.push(
        await issueDocument(tx, {
          cafe,
          order,
          kind: 'credit_note',
          amountPaise: amount,
          taxPaise,
          dedupeKey,
          refundId,
          originalInvoiceId: invoice.id,
          snapshot: {
            seller: invoice.snapshot.seller,
            orderNumber: order.orderNumber,
            originalInvoiceNumber: invoice.number,
            reason,
            taxablePaise: amount - taxPaise,
            taxPaise,
            totalPaise: amount,
          },
        })
      );
    };

    for (const refund of order.refunds.filter((r) => r.status === 'processed')) {
      if (notes.some((note) => note.refundId === refund.id)) continue;
      await add({
        amountPaise: refund.amountPaise,
        dedupeKey: `refund:${refund.id}`,
        refundId: refund.id,
        reason: refund.reason,
      });
    }
    if (CLOSED_STATUSES.includes(order.status)) {
      await add({
        amountPaise: invoice.amountPaise,
        dedupeKey: `cancel:${order.id}`,
        reason: order.statusReason || 'Order cancelled',
      });
    }
    return issued;
  });
}

const reportFailure = (orderId) => (err) => {
  console.error(`[invoices] Could not issue a document for order ${orderId}:`, err.message);
  return null;
};

/** Issues what is due for all cafes, oldest payment first. Runs with the order sweep. */
export async function sweepTaxInvoices() {
  const cafes = await prisma.cafe.findMany({
    where: { invoiceMode: { in: ['on_payment', 'on_completion'] }, gstin: { not: '' }, invoiceSince: { not: null } },
    select: CAFE_FIELDS,
  });
  for (const cafe of cafes) {
    const due = await prisma.order.findMany({
      where: dueOrdersWhere(cafe),
      orderBy: [{ paidAt: 'asc' }, { orderNumber: 'asc' }],
      take: BATCH,
      select: { id: true },
    });
    for (const { id } of due) await issueInvoice(cafe, id).catch(reportFailure(id));
  }

  // Corrections are owed for every invoice ever issued, also after the setting was turned off
  const toCorrect = await prisma.order.findMany({
    where: {
      invoiceNumber: { not: null },
      updatedAt: { gte: new Date(Date.now() - CORRECTION_DAYS * 24 * 60 * 60 * 1000) },
      OR: [
        { refunds: { some: { status: 'processed', creditNotes: { none: {} } } } },
        {
          status: { in: CLOSED_STATUSES },
          taxInvoices: { none: { dedupeKey: { startsWith: 'cancel:' } } },
        },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: BATCH,
    select: { id: true, cafe: { select: CAFE_FIELDS } },
  });
  for (const { id, cafe } of toCorrect) await issueCreditNotes(cafe, id).catch(reportFailure(id));
}

const formatDocument = (document) => ({
  number: document.number,
  kind: document.kind,
  issuedAt: document.issuedAt,
  amountPaise: document.amountPaise,
  taxPaise: document.taxPaise,
});

/**
 * An order's tax documents for a bill that is about to be shown. Issues the invoice first when it is
 * due, so a guest who just paid doesn't have to wait for the next sweep.
 */
export async function getOrderDocuments(order) {
  let invoiceNumber = order.invoiceNumber;
  if (!invoiceNumber) {
    if (!PAID_STATUSES.includes(order.paymentStatus)) return { invoiceNumber: '', invoice: null, creditNotes: [] };
    const cafe = await prisma.cafe.findUnique({ where: { id: order.cafeId }, select: CAFE_FIELDS });
    if (!dueOrdersWhere(cafe)) return { invoiceNumber: '', invoice: null, creditNotes: [] };
    const issued = await issueInvoice(cafe, order.id).catch(reportFailure(order.id));
    invoiceNumber = issued?.number;
  }
  const documents = await prisma.taxInvoice.findMany({
    where: { orderId: order.id },
    orderBy: { issuedAt: 'asc' },
  });
  const invoice = documents.find((d) => d.kind === 'invoice');
  return {
    invoiceNumber: invoice?.number || invoiceNumber || '',
    // Who sold it, as on the day, even if the cafe has moved since
    invoice: invoice ? { ...formatDocument(invoice), seller: invoice.snapshot.seller } : null,
    creditNotes: documents.filter((d) => d.kind === 'credit_note').map(formatDocument),
  };
}

/** The cafe details a bill prints: the invoice's own once there is one. */
export const sellerFields = (invoice) =>
  invoice
    ? {
        cafeName: invoice.seller.name,
        cafeAddress: invoice.seller.address,
        cafePhone: invoice.seller.phone,
        cafeGstin: invoice.seller.gstin,
      }
    : {};

export async function updateInvoiceSettings({ cafeId, user, body = {} }) {
  const id = toObjectId(cafeId, 'cafeId');
  const mode = String(body.mode || '');
  if (!INVOICE_MODES.includes(mode)) {
    throw createAdminError(`mode must be one of: ${INVOICE_MODES.join(', ')}.`, 400);
  }
  const cafe = await prisma.cafe.findUnique({ where: { id }, select: CAFE_FIELDS });
  if (!cafe) throw createAdminError('Cafe not found.', 404);
  if (mode !== 'off') {
    if (!cafe.gstin) throw createAdminError('Add your GSTIN before you turn on tax invoices.', 409);
    if (!(cafe.address || cafe.location)) {
      throw createAdminError('Add your cafe’s address before you turn on tax invoices.', 409);
    }
    if (cafe.invoiceMode === 'off' && body.accountantConfirmed !== true) {
      throw createAdminError('Confirm that your accountant has checked these settings.', 400);
    }
  }
  if (mode === cafe.invoiceMode) return;

  await prisma.cafe.update({
    where: { id },
    data: { invoiceMode: mode, ...(cafe.invoiceMode === 'off' ? { invoiceSince: new Date() } : {}) },
  });
  await recordAdminAudit({
    cafeId: id,
    workspaceName: cafe.name,
    user,
    action: 'admin.settings.invoices_updated',
    event: `Changed tax invoices from ${cafe.invoiceMode} to ${mode}${
      body.accountantConfirmed === true ? ' (confirmed that an accountant checked the settings)' : ''
    }`,
  });
}

/** The invoices and credit notes a cafe issued between two local days, in the order of issue. */
export async function listTaxInvoices({ cafeId, query = {} }) {
  const id = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id }, select: { timezone: true } });
  if (!cafe) throw createAdminError('Cafe not found.', 404);
  const first = getDateBoundsInTimezone(cafe.timezone, query.startDate);
  const last = getDateBoundsInTimezone(cafe.timezone, query.endDate);
  if (!first || !last || last.start < first.start) {
    throw createAdminError('Choose a start and an end date (YYYY-MM-DD).', 400);
  }
  if (last.end - first.start > MAX_REGISTER_DAYS * 24 * 60 * 60 * 1000) {
    throw createAdminError('Choose at most one year at a time.', 400);
  }

  const documents = await prisma.taxInvoice.findMany({
    where: { cafeId: id, issuedAt: { gte: first.start, lte: last.end } },
    orderBy: [{ issuedAt: 'asc' }, { sequence: 'asc' }],
  });
  const invoices = documents.map((d) => ({
    ...formatDocument(d),
    orderNumber: d.snapshot.orderNumber,
    originalInvoiceNumber: d.snapshot.originalInvoiceNumber || '',
    gstin: d.snapshot.seller.gstin,
    taxablePaise: d.snapshot.taxablePaise,
    cgstPaise: Math.floor(d.taxPaise / 2),
    sgstPaise: d.taxPaise - Math.floor(d.taxPaise / 2),
  }));
  return { invoices, timezone: resolveIanaTimezone(cafe.timezone) };
}

const rupees = (paise) => (paise / 100).toFixed(2);

/** The same list as a spreadsheet for the accountant. Credit notes are negative. */
export async function exportTaxInvoicesCsv(input) {
  const { invoices, timezone } = await listTaxInvoices(input);
  const rows = invoices.map((d) => {
    const sign = d.kind === 'credit_note' ? -1 : 1;
    return [
      formatLocalDate(d.issuedAt, timezone),
      d.kind === 'credit_note' ? 'Credit note' : 'Tax invoice',
      d.number,
      d.originalInvoiceNumber,
      d.orderNumber,
      d.gstin,
      ...[d.taxablePaise, d.cgstPaise, d.sgstPaise, d.amountPaise].map((paise) => Number(rupees(sign * paise))),
    ];
  });
  const header = [
    'Date',
    'Document',
    'Number',
    'Corrects invoice',
    'Order',
    'Seller GSTIN',
    'Taxable value (INR)',
    'CGST (INR)',
    'SGST (INR)',
    'Total (INR)',
  ];
  return `\uFEFF${[header, ...rows].map(csvRow).join('\r\n')}\r\n`;
}
