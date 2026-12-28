import ExcelJS from 'exceljs';
import { isEligibleOrderRevenue } from './adminHelpers.js';

const CURRENCY_FORMAT = '"₹"#,##0.00';
const INTEGER_FORMAT = '#,##0';
const PERCENT_FORMAT = '0.0%';

const HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF173F35' },
};

const SUBHEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEAF1EE' },
};

const ZEBRA_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAF9' },
};

const TOTAL_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEFF4F1' },
};

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FFD6DED9' } },
  left: { style: 'thin', color: { argb: 'FFD6DED9' } },
  bottom: { style: 'thin', color: { argb: 'FFD6DED9' } },
  right: { style: 'thin', color: { argb: 'FFD6DED9' } },
};

const HEADER_FONT = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
const TITLE_FONT = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FF173F35' } };
const SECTION_FONT = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF173F35' } };
const BODY_FONT = { name: 'Calibri', size: 10, color: { argb: 'FF1E2924' } };
const BOLD_FONT = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF173F35' } };

const STATUS_LABELS = Object.freeze({
  new: 'New',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  completed: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
});

const PAYMENT_METHOD_LABELS = Object.freeze({
  razorpay: 'Online (Razorpay)',
  pay_at_counter: 'Pay at Counter',
  upi: 'Direct UPI',
  cash: 'Cash',
  card: 'Card at Counter',
});

const ORDER_TYPE_LABELS = Object.freeze({
  dine_in: 'Table',
  takeaway: 'Takeaway',
  counter: 'Counter sale',
});

/** How the money really came in, where staff recorded it; otherwise how the guest chose to pay. */
function paymentMethodKey(order) {
  if (order.paymentMethod === 'razorpay' || order.billPaymentId) return 'razorpay';
  const recorded = (order.counterPayments || []).find((entry) => entry.kind === 'payment')?.method;
  if (recorded && PAYMENT_METHOD_LABELS[recorded]) return recorded;
  return order.upi?.chosen ? 'upi' : 'pay_at_counter';
}

function toInr(paise) {
  return Math.round(Number(paise || 0)) / 100;
}

function csvCell(rawValue) {
  let str = rawValue === null || rawValue === undefined ? '' : String(rawValue);
  // Text that a spreadsheet would run as a formula. Negative amounts are numbers and stay as they are.
  if (typeof rawValue !== 'number' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function csvRow(cells) {
  return cells.map(csvCell).join(',');
}

export function formatLocalDate(dateValue, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(dateValue));
}

function formatLocalDateTime(dateValue, timeZone) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(dateValue));
}

function styleTableHeader(row, colCount) {
  row.height = 24;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = THIN_BORDER;
  }
}

function styleDataRow(row, colCount, { isZebra = false, isTotal = false, rightAlignCols = [] } = {}) {
  row.height = isTotal ? 22 : 20;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    if (isTotal) {
      cell.fill = TOTAL_FILL;
      cell.font = BOLD_FONT;
    } else {
      if (isZebra) cell.fill = ZEBRA_FILL;
      cell.font = BODY_FONT;
    }
    cell.border = THIN_BORDER;
    cell.alignment = {
      vertical: 'middle',
      horizontal: rightAlignCols.includes(c) ? 'right' : 'left',
      wrapText: true,
    };
  }
}

function autoFitColumns(sheet, minWidth = 12, maxWidth = 42) {
  sheet.columns.forEach((column) => {
    let maxLen = minWidth;
    column.eachCell({ includeEmpty: false }, (cell) => {
      const val = cell.value;
      const str =
        val && typeof val === 'object' && 'text' in val
          ? String(val.text)
          : val === null || val === undefined
            ? ''
            : String(val);
      const longestLine = str.split('\n').reduce((m, line) => Math.max(m, line.length), 0);
      if (longestLine + 3 > maxLen) {
        maxLen = longestLine + 3;
      }
    });
    column.width = Math.min(maxLen, maxWidth);
  });
}

function safeFileSlug(raw) {
  return String(raw || 'cafeflow')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'cafeflow';
}

export function buildReportFilename({ cafeSlug, startYmd, endYmd, extension }) {
  const slug = safeFileSlug(cafeSlug);
  const rangePart = startYmd && endYmd ? `${startYmd}_to_${endYmd}` : new Date().toISOString().slice(0, 10);
  return `${slug}-report-${rangePart}.${extension}`;
}

export function formatOverviewCsv(overview) {
  const startLocal = formatLocalDate(overview.startDate, overview.timezone);
  const endLocal = formatLocalDate(overview.endDate, overview.timezone);

  const lines = [
    csvRow(['metric', 'value']),
    csvRow(['cafeName', overview.cafeName || 'CafeFlow']),
    csvRow(['timezone', overview.timezone]),
    csvRow(['period', `${startLocal} to ${endLocal}`]),
    csvRow(['startDate', overview.startDate]),
    csvRow(['endDate', overview.endDate]),
    csvRow(['grossSalesInr', toInr(overview.summary.grossSalesPaise).toFixed(2)]),
    csvRow(['refundedInr', toInr(overview.summary.refundedPaise).toFixed(2)]),
    csvRow(['refundedOrdersCount', overview.summary.refundedOrdersCount]),
    csvRow(['netSalesPaise', overview.summary.netSalesPaise]),
    csvRow(['netSalesInr', toInr(overview.summary.netSalesPaise).toFixed(2)]),
    csvRow(['ordersCount', overview.summary.ordersCount]),
    csvRow(['averageOrderValuePaise', overview.summary.averageOrderValuePaise]),
    csvRow(['averageOrderValueInr', toInr(overview.summary.averageOrderValuePaise).toFixed(2)]),
    '',
    csvRow(['categoryName', 'unitsSold', 'grossSalesInr', 'grossSalesPaise']),
    ...(overview.salesByCategory || []).map((row) =>
      csvRow([
        row.categoryName,
        row.unitsSold,
        toInr(row.grossSalesPaise).toFixed(2),
        row.grossSalesPaise,
      ])
    ),
    '',
    csvRow(['date', 'ordersCount', 'netSalesPaise', 'netSalesInr']),
    ...(overview.dailyBreakdown || []).map((row) =>
      csvRow([row.date, row.ordersCount, row.netSalesPaise, toInr(row.netSalesPaise).toFixed(2)])
    ),
    '',
    csvRow(['orderType', 'ordersCount', 'netSalesPaise', 'netSalesInr']),
    ...(overview.salesByOrderType || []).map((row) =>
      csvRow([
        ORDER_TYPE_LABELS[row.orderType] || row.orderType,
        row.ordersCount,
        row.netSalesPaise,
        toInr(row.netSalesPaise).toFixed(2),
      ])
    ),
  ];

  return `\uFEFF${lines.join('\r\n')}`;
}

export async function buildOverviewExcelBuffer({
  cafe,
  overview,
  allOrders = [],
  eligibleOrders = [],
  refundByOrderId = new Map(),
  categoryByItemId = new Map(),
  categoryNameById = new Map(),
  tableUtilization = { totalTables: 0, occupiedTables: 0, availableTables: 0 },
}) {
  const timeZone = overview.timezone;
  const startYmd = formatLocalDate(overview.startDate, timeZone);
  const endYmd = formatLocalDate(overview.endDate, timeZone);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CafeFlow';
  workbook.created = new Date();
  workbook.modified = new Date();

  // Compute rich financial aggregates from eligible orders
  let grossSubtotalPaise = 0;
  let totalDiscountPaise = 0;
  let totalTaxPaise = 0;
  let totalRefundedPaise = 0;

  const paymentMethodAgg = new Map();
  const statusAgg = new Map();
  const dailyAgg = new Map();
  const itemAgg = new Map();

  for (const ord of allOrders) {
    const statusKey = ord.status || 'new';
    statusAgg.set(statusKey, (statusAgg.get(statusKey) || 0) + 1);
  }

  for (const ord of eligibleOrders) {
    const refunded = refundByOrderId.get(String(ord.id)) || 0;
    const discount = Number(ord.discountPaise || 0) + Number(ord.loyaltyDiscountPaise || 0);
    const subtotal = Number(ord.subtotalPaise || 0);
    const tax = Number(ord.taxPaise || 0);
    const net = Math.max(0, Number(ord.totalPaise || 0) - refunded);

    grossSubtotalPaise += subtotal;
    totalDiscountPaise += discount;
    totalTaxPaise += tax;
    totalRefundedPaise += refunded;

    const methodKey = paymentMethodKey(ord);
    const pmCur = paymentMethodAgg.get(methodKey) || { count: 0, netPaise: 0 };
    pmCur.count += 1;
    pmCur.netPaise += net;
    paymentMethodAgg.set(methodKey, pmCur);

    const dayKey = formatLocalDate(ord.createdAt, timeZone);
    const dayCur = dailyAgg.get(dayKey) || {
      date: dayKey,
      ordersCount: 0,
      subtotalPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      refundedPaise: 0,
      netSalesPaise: 0,
    };
    dayCur.ordersCount += 1;
    dayCur.subtotalPaise += subtotal;
    dayCur.discountPaise += discount;
    dayCur.taxPaise += tax;
    dayCur.refundedPaise += refunded;
    dayCur.netSalesPaise += net;
    dailyAgg.set(dayKey, dayCur);

    for (const line of ord.items || []) {
      const name = line.nameSnapshot || 'Item';
      const catId = line.menuItemId ? categoryByItemId.get(String(line.menuItemId)) || null : null;
      const categoryName = catId ? categoryNameById.get(catId) || 'Uncategorized' : 'Uncategorized';
      const itemCur = itemAgg.get(name) || {
        name,
        categoryName,
        unitsSold: 0,
        grossRevenuePaise: 0,
      };
      itemCur.unitsSold += Number(line.quantity || 0);
      itemCur.grossRevenuePaise += Number(line.lineTotalPaise || 0);
      itemAgg.set(name, itemCur);
    }
  }

  const cancelledOrRejectedCount =
    (statusAgg.get('cancelled') || 0) + (statusAgg.get('rejected') || 0);

  // ── Sheet 1: Executive Summary ─────────────────────────────────────────────
  const summarySheet = workbook.addWorksheet('Executive Summary', {
    views: [{ showGridLines: true }],
  });

  summarySheet.mergeCells('A1:D1');
  const titleCell = summarySheet.getCell('A1');
  titleCell.value = `${cafe?.name || 'CafeFlow'} — Sales & Operations Report`;
  titleCell.font = TITLE_FONT;
  summarySheet.getRow(1).height = 28;

  const metaRows = [
    ['Cafe', cafe?.name || 'CafeFlow'],
    ['Report Period', `${startYmd} to ${endYmd}`],
    ['Timezone', timeZone],
    ['Generated At', formatLocalDateTime(new Date(), timeZone)],
  ];
  metaRows.forEach(([label, value], idx) => {
    const r = summarySheet.getRow(idx + 2);
    r.getCell(1).value = label;
    r.getCell(1).font = BOLD_FONT;
    r.getCell(1).fill = SUBHEADER_FILL;
    r.getCell(1).border = THIN_BORDER;
    r.getCell(2).value = value;
    r.getCell(2).font = BODY_FONT;
    r.getCell(2).border = THIN_BORDER;
    r.height = 20;
  });

  let cursor = 7;
  const kpiTitleRow = summarySheet.getRow(cursor++);
  kpiTitleRow.getCell(1).value = 'Key Performance Summary';
  kpiTitleRow.getCell(1).font = SECTION_FONT;

  const kpiHeader = summarySheet.getRow(cursor++);
  kpiHeader.values = ['Metric', 'Value', 'Notes'];
  styleTableHeader(kpiHeader, 3);

  const kpiRows = [
    ['Net Sales (INR)', toInr(overview.summary.netSalesPaise), 'Settled eligible orders minus refunds', CURRENCY_FORMAT],
    ['Gross Subtotal (INR)', toInr(grossSubtotalPaise), 'Item totals before discounts & tax', CURRENCY_FORMAT],
    ['Discounts & Loyalty (INR)', toInr(totalDiscountPaise), 'Coupons + redeemed loyalty points', CURRENCY_FORMAT],
    ['Tax Collected (INR)', toInr(totalTaxPaise), 'Tax across eligible orders', CURRENCY_FORMAT],
    ['Refunded Amount (INR)', toInr(totalRefundedPaise), 'Given back on orders that were already served', CURRENCY_FORMAT],
    ['Average Order Value (INR)', toInr(overview.summary.averageOrderValuePaise), 'Net sales / eligible orders', CURRENCY_FORMAT],
    ['Eligible Settled Orders', overview.summary.ordersCount, 'Orders paid online or at the counter', INTEGER_FORMAT],
    ['Total Placed Orders', allOrders.length, 'Includes active, completed, cancelled & rejected', INTEGER_FORMAT],
    ['Cancelled / Rejected Orders', cancelledOrRejectedCount, 'Excluded from net sales', INTEGER_FORMAT],
    [
      'Current Table Occupancy',
      `${tableUtilization.occupiedTables} / ${tableUtilization.totalTables}`,
      `${tableUtilization.availableTables} tables currently available`,
      null,
    ],
  ];

  kpiRows.forEach(([label, val, notes, numFmt], idx) => {
    const row = summarySheet.getRow(cursor++);
    row.values = [label, val, notes];
    if (numFmt) row.getCell(2).numFmt = numFmt;
    styleDataRow(row, 3, { isZebra: idx % 2 === 1, rightAlignCols: [2] });
  });

  cursor += 1;
  const pmTitleRow = summarySheet.getRow(cursor++);
  pmTitleRow.getCell(1).value = 'Breakdown by Payment Method (Eligible Orders)';
  pmTitleRow.getCell(1).font = SECTION_FONT;

  const pmHeader = summarySheet.getRow(cursor++);
  pmHeader.values = ['Payment Method', 'Orders', 'Net Sales (INR)', 'Revenue Share (%)'];
  styleTableHeader(pmHeader, 4);

  const totalEligibleNetPaise = Math.max(0, overview.summary.netSalesPaise);
  const pmEntries = Array.from(paymentMethodAgg.entries()).sort((a, b) => b[1].netPaise - a[1].netPaise);
  if (pmEntries.length === 0) {
    const emptyRow = summarySheet.getRow(cursor++);
    emptyRow.values = ['No eligible orders in this date range', 0, 0, 0];
    emptyRow.getCell(2).numFmt = INTEGER_FORMAT;
    emptyRow.getCell(3).numFmt = CURRENCY_FORMAT;
    emptyRow.getCell(4).numFmt = PERCENT_FORMAT;
    styleDataRow(emptyRow, 4, { rightAlignCols: [2, 3, 4] });
  } else {
    pmEntries.forEach(([key, agg], idx) => {
      const row = summarySheet.getRow(cursor++);
      const share = totalEligibleNetPaise > 0 ? agg.netPaise / totalEligibleNetPaise : 0;
      row.values = [PAYMENT_METHOD_LABELS[key] || key, agg.count, toInr(agg.netPaise), share];
      row.getCell(2).numFmt = INTEGER_FORMAT;
      row.getCell(3).numFmt = CURRENCY_FORMAT;
      row.getCell(4).numFmt = PERCENT_FORMAT;
      styleDataRow(row, 4, { isZebra: idx % 2 === 1, rightAlignCols: [2, 3, 4] });
    });
  }

  cursor += 1;
  const typeTitleRow = summarySheet.getRow(cursor++);
  typeTitleRow.getCell(1).value = 'Breakdown by Order Type (Eligible Orders)';
  typeTitleRow.getCell(1).font = SECTION_FONT;

  const typeHeader = summarySheet.getRow(cursor++);
  typeHeader.values = ['Order Type', 'Orders', 'Net Sales (INR)', 'Revenue Share (%)'];
  styleTableHeader(typeHeader, 4);

  (overview.salesByOrderType || []).forEach((entry, idx) => {
    const row = summarySheet.getRow(cursor++);
    const share = totalEligibleNetPaise > 0 ? entry.netSalesPaise / totalEligibleNetPaise : 0;
    row.values = [
      ORDER_TYPE_LABELS[entry.orderType] || entry.orderType,
      entry.ordersCount,
      toInr(entry.netSalesPaise),
      share,
    ];
    row.getCell(2).numFmt = INTEGER_FORMAT;
    row.getCell(3).numFmt = CURRENCY_FORMAT;
    row.getCell(4).numFmt = PERCENT_FORMAT;
    styleDataRow(row, 4, { isZebra: idx % 2 === 1, rightAlignCols: [2, 3, 4] });
  });

  cursor += 1;
  const stTitleRow = summarySheet.getRow(cursor++);
  stTitleRow.getCell(1).value = 'All Orders by Status';
  stTitleRow.getCell(1).font = SECTION_FONT;

  const stHeader = summarySheet.getRow(cursor++);
  stHeader.values = ['Order Status', 'Orders', 'Share of Placed Orders (%)'];
  styleTableHeader(stHeader, 3);

  const statusEntries = Array.from(statusAgg.entries()).sort((a, b) => b[1] - a[1]);
  if (statusEntries.length === 0) {
    const emptyRow = summarySheet.getRow(cursor++);
    emptyRow.values = ['No orders in this date range', 0, 0];
    emptyRow.getCell(2).numFmt = INTEGER_FORMAT;
    emptyRow.getCell(3).numFmt = PERCENT_FORMAT;
    styleDataRow(emptyRow, 3, { rightAlignCols: [2, 3] });
  } else {
    statusEntries.forEach(([key, count], idx) => {
      const row = summarySheet.getRow(cursor++);
      const share = allOrders.length > 0 ? count / allOrders.length : 0;
      row.values = [STATUS_LABELS[key] || key, count, share];
      row.getCell(2).numFmt = INTEGER_FORMAT;
      row.getCell(3).numFmt = PERCENT_FORMAT;
      styleDataRow(row, 3, { isZebra: idx % 2 === 1, rightAlignCols: [2, 3] });
    });
  }
  autoFitColumns(summarySheet, 18, 46);

  // ── Sheet 2: Daily Performance ─────────────────────────────────────────────
  const dailySheet = workbook.addWorksheet('Daily Performance', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const dailyHeaders = [
    'Date',
    'Orders',
    'Gross Subtotal (INR)',
    'Discounts (INR)',
    'Tax (INR)',
    'Refunded (INR)',
    'Net Sales (INR)',
    'Avg. Order Value (INR)',
  ];
  styleTableHeader(dailySheet.addRow(dailyHeaders), dailyHeaders.length);
  dailySheet.autoFilter = { from: 'A1', to: 'H1' };

  const dailyRows = Array.from(dailyAgg.values()).sort((a, b) => a.date.localeCompare(b.date));
  dailyRows.forEach((d, idx) => {
    const aovPaise = d.ordersCount > 0 ? Math.round(d.netSalesPaise / d.ordersCount) : 0;
    const row = dailySheet.addRow([
      d.date,
      d.ordersCount,
      toInr(d.subtotalPaise),
      toInr(d.discountPaise),
      toInr(d.taxPaise),
      toInr(d.refundedPaise),
      toInr(d.netSalesPaise),
      toInr(aovPaise),
    ]);
    row.getCell(2).numFmt = INTEGER_FORMAT;
    for (let c = 3; c <= 8; c += 1) row.getCell(c).numFmt = CURRENCY_FORMAT;
    styleDataRow(row, 8, { isZebra: idx % 2 === 1, rightAlignCols: [2, 3, 4, 5, 6, 7, 8] });
  });

  const dailyTotalRow = dailySheet.addRow([
    'Total',
    overview.summary.ordersCount,
    toInr(grossSubtotalPaise),
    toInr(totalDiscountPaise),
    toInr(totalTaxPaise),
    toInr(totalRefundedPaise),
    toInr(overview.summary.netSalesPaise),
    toInr(overview.summary.averageOrderValuePaise),
  ]);
  dailyTotalRow.getCell(2).numFmt = INTEGER_FORMAT;
  for (let c = 3; c <= 8; c += 1) dailyTotalRow.getCell(c).numFmt = CURRENCY_FORMAT;
  styleDataRow(dailyTotalRow, 8, { isTotal: true, rightAlignCols: [2, 3, 4, 5, 6, 7, 8] });
  autoFitColumns(dailySheet, 14, 28);

  // ── Sheet 3: Sales by Category ─────────────────────────────────────────────
  const catSheet = workbook.addWorksheet('Sales by Category', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const catHeaders = ['Category', 'Units Sold', 'Gross Sales (INR)', 'Share (%)'];
  styleTableHeader(catSheet.addRow(catHeaders), catHeaders.length);
  catSheet.autoFilter = { from: 'A1', to: 'D1' };

  const catRows = overview.salesByCategory || [];
  const totalCatUnits = catRows.reduce((s, r) => s + Number(r.unitsSold || 0), 0);
  const totalCatPaise = catRows.reduce((s, r) => s + Number(r.grossSalesPaise || 0), 0);

  catRows.forEach((cat, idx) => {
    const share = totalCatPaise > 0 ? Number(cat.grossSalesPaise || 0) / totalCatPaise : 0;
    const row = catSheet.addRow([
      cat.categoryName,
      Number(cat.unitsSold || 0),
      toInr(cat.grossSalesPaise),
      share,
    ]);
    row.getCell(2).numFmt = INTEGER_FORMAT;
    row.getCell(3).numFmt = CURRENCY_FORMAT;
    row.getCell(4).numFmt = PERCENT_FORMAT;
    styleDataRow(row, 4, { isZebra: idx % 2 === 1, rightAlignCols: [2, 3, 4] });
  });

  const catTotalRow = catSheet.addRow([
    'Total',
    totalCatUnits,
    toInr(totalCatPaise),
    totalCatPaise > 0 ? 1 : 0,
  ]);
  catTotalRow.getCell(2).numFmt = INTEGER_FORMAT;
  catTotalRow.getCell(3).numFmt = CURRENCY_FORMAT;
  catTotalRow.getCell(4).numFmt = PERCENT_FORMAT;
  styleDataRow(catTotalRow, 4, { isTotal: true, rightAlignCols: [2, 3, 4] });
  autoFitColumns(catSheet, 16, 36);

  // ── Sheet 4: Top Selling Items ─────────────────────────────────────────────
  const itemSheet = workbook.addWorksheet('Top Selling Items', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const itemHeaders = ['Rank', 'Item Name', 'Category', 'Units Sold', 'Gross Revenue (INR)', 'Avg. Unit Price (INR)'];
  styleTableHeader(itemSheet.addRow(itemHeaders), itemHeaders.length);
  itemSheet.autoFilter = { from: 'A1', to: 'F1' };

  const sortedItems = Array.from(itemAgg.values()).sort(
    (a, b) => b.unitsSold - a.unitsSold || b.grossRevenuePaise - a.grossRevenuePaise
  );
  let totalItemUnits = 0;
  let totalItemRevenuePaise = 0;

  sortedItems.forEach((item, idx) => {
    totalItemUnits += item.unitsSold;
    totalItemRevenuePaise += item.grossRevenuePaise;
    const avgUnitPaise = item.unitsSold > 0 ? Math.round(item.grossRevenuePaise / item.unitsSold) : 0;
    const row = itemSheet.addRow([
      idx + 1,
      item.name,
      item.categoryName,
      item.unitsSold,
      toInr(item.grossRevenuePaise),
      toInr(avgUnitPaise),
    ]);
    row.getCell(1).numFmt = INTEGER_FORMAT;
    row.getCell(4).numFmt = INTEGER_FORMAT;
    row.getCell(5).numFmt = CURRENCY_FORMAT;
    row.getCell(6).numFmt = CURRENCY_FORMAT;
    styleDataRow(row, 6, { isZebra: idx % 2 === 1, rightAlignCols: [1, 4, 5, 6] });
  });

  const itemTotalRow = itemSheet.addRow([
    '',
    'Total',
    '',
    totalItemUnits,
    toInr(totalItemRevenuePaise),
    totalItemUnits > 0 ? toInr(Math.round(totalItemRevenuePaise / totalItemUnits)) : 0,
  ]);
  itemTotalRow.getCell(4).numFmt = INTEGER_FORMAT;
  itemTotalRow.getCell(5).numFmt = CURRENCY_FORMAT;
  itemTotalRow.getCell(6).numFmt = CURRENCY_FORMAT;
  styleDataRow(itemTotalRow, 6, { isTotal: true, rightAlignCols: [4, 5, 6] });
  autoFitColumns(itemSheet, 14, 36);

  // ── Sheet 5: Order Details ─────────────────────────────────────────────────
  const ordersSheet = workbook.addWorksheet('Order Details', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const orderHeaders = [
    'Order #',
    'Date & Time',
    'Table',
    'Order Type',
    'Status',
    'Payment Method',
    'Payment Status',
    'Units',
    'Items Summary',
    'Subtotal (INR)',
    'Discount (INR)',
    'Tax (INR)',
    'Total (INR)',
    'Refunded (INR)',
    'Net Amount (INR)',
  ];
  styleTableHeader(ordersSheet.addRow(orderHeaders), orderHeaders.length);
  ordersSheet.autoFilter = { from: 'A1', to: 'O1' };

  let ordersSubtotal = 0;
  let ordersDiscount = 0;
  let ordersTax = 0;
  let ordersTotal = 0;
  let ordersRefunded = 0;
  let ordersNet = 0;
  let ordersUnits = 0;

  allOrders.forEach((ord, idx) => {
    const lineItems = Array.isArray(ord.items) ? ord.items : [];
    const units = lineItems.reduce((sum, l) => sum + Number(l.quantity || 0), 0);
    const itemsSummary = lineItems
      .map((l) => `${Number(l.quantity || 0)}x ${l.nameSnapshot || 'Item'}`)
      .join(', ');
    const methodKey = paymentMethodKey(ord);
    const discount = Number(ord.discountPaise || 0) + Number(ord.loyaltyDiscountPaise || 0);
    const refunded = refundByOrderId.get(String(ord.id)) || 0;
    const isEligible = isEligibleOrderRevenue(ord);
    const netPaise = isEligible ? Math.max(0, Number(ord.totalPaise || 0) - refunded) : 0;

    ordersUnits += units;
    ordersSubtotal += Number(ord.subtotalPaise || 0);
    ordersDiscount += discount;
    ordersTax += Number(ord.taxPaise || 0);
    ordersTotal += Number(ord.totalPaise || 0);
    ordersRefunded += refunded;
    ordersNet += netPaise;

    const row = ordersSheet.addRow([
      ord.orderNumber,
      formatLocalDateTime(ord.createdAt, timeZone),
      ord.tableNumber || '',
      ORDER_TYPE_LABELS[ord.orderType || 'dine_in'] || ord.orderType,
      STATUS_LABELS[ord.status] || ord.status,
      PAYMENT_METHOD_LABELS[methodKey] || methodKey,
      ord.paymentStatus || '',
      units,
      itemsSummary,
      toInr(ord.subtotalPaise),
      toInr(discount),
      toInr(ord.taxPaise),
      toInr(ord.totalPaise),
      toInr(refunded),
      toInr(netPaise),
    ]);
    row.getCell(1).numFmt = INTEGER_FORMAT;
    row.getCell(8).numFmt = INTEGER_FORMAT;
    for (let c = 10; c <= 15; c += 1) row.getCell(c).numFmt = CURRENCY_FORMAT;
    styleDataRow(row, 15, {
      isZebra: idx % 2 === 1,
      rightAlignCols: [1, 8, 10, 11, 12, 13, 14, 15],
    });
  });

  const orderTotalRow = ordersSheet.addRow([
    'Total',
    '',
    '',
    '',
    `${allOrders.length} orders`,
    '',
    '',
    ordersUnits,
    '',
    toInr(ordersSubtotal),
    toInr(ordersDiscount),
    toInr(ordersTax),
    toInr(ordersTotal),
    toInr(ordersRefunded),
    toInr(ordersNet),
  ]);
  orderTotalRow.getCell(8).numFmt = INTEGER_FORMAT;
  for (let c = 10; c <= 15; c += 1) orderTotalRow.getCell(c).numFmt = CURRENCY_FORMAT;
  styleDataRow(orderTotalRow, 15, {
    isTotal: true,
    rightAlignCols: [8, 10, 11, 12, 13, 14, 15],
  });
  autoFitColumns(ordersSheet, 12, 48);

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
    filename: buildReportFilename({
      cafeSlug: cafe?.slug,
      startYmd,
      endYmd,
      extension: 'xlsx',
    }),
  };
}
