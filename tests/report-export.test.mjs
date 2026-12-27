import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from '../server/node_modules/exceljs/lib/exceljs.nodejs.js';
import {
  buildOverviewExcelBuffer,
  formatOverviewCsv,
} from '../server/src/services/admin/reportExportService.js';

test('formatOverviewCsv escapes formulas, preserves required keys, and includes UTF-8 BOM', () => {
  const csv = formatOverviewCsv({
    cafeName: 'Willow & Oak',
    timezone: 'Asia/Kolkata',
    startDate: '2026-12-01T00:00:00.000Z',
    endDate: '2026-12-25T23:59:59.999Z',
    summary: {
      netSalesPaise: 4000,
      ordersCount: 1,
      averageOrderValuePaise: 4000,
    },
    salesByCategory: [{ categoryName: '=SUM(A1:A2)', unitsSold: 2, grossSalesPaise: 4000 }],
    dailyBreakdown: [{ date: '2026-12-25', ordersCount: 1, netSalesPaise: 4000 }],
    salesByOrderType: [{ orderType: 'takeaway', ordersCount: 1, netSalesPaise: 4000 }],
  });

  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.ok(csv.includes('metric,value'));
  assert.ok(csv.includes('netSalesPaise,4000'));
  assert.ok(csv.includes('netSalesInr,40.00'));
  assert.ok(csv.includes("'=SUM(A1:A2),2,40.00,4000"));
  assert.ok(csv.endsWith('orderType,ordersCount,netSalesPaise,netSalesInr\r\nTakeaway,1,4000,40.00'));
});

test('buildOverviewExcelBuffer produces 5 structured worksheets with accurate INR figures', async () => {
  const cafe = { name: 'Willow & Oak', slug: 'willow-and-oak' };
  const overview = {
    cafeName: cafe.name,
    timezone: 'Asia/Kolkata',
    startDate: '2026-12-25T00:00:00.000Z',
    endDate: '2026-12-25T18:29:59.999Z',
    summary: {
      netSalesPaise: 32000,
      ordersCount: 2,
      averageOrderValuePaise: 16000,
    },
    salesByCategory: [
      { categoryId: 'cat-1', categoryName: 'Coffee', unitsSold: 2, grossSalesPaise: 30000 },
      { categoryId: 'cat-2', categoryName: 'Bakery', unitsSold: 1, grossSalesPaise: 5000 },
    ],
    dailyBreakdown: [{ date: '2026-12-25', ordersCount: 2, netSalesPaise: 32000 }],
    salesByOrderType: [
      { orderType: 'dine_in', ordersCount: 1, netSalesPaise: 18900 },
      { orderType: 'takeaway', ordersCount: 1, netSalesPaise: 13100 },
      { orderType: 'counter', ordersCount: 0, netSalesPaise: 0 },
    ],
  };

  const eligibleOrders = [
    {
      id: 'ord-1',
      orderNumber: 1001,
      tableNumber: '03',
      status: 'completed',
      paymentMethod: 'razorpay',
      paymentStatus: 'Paid',
      upi: { chosen: false },
      subtotalPaise: 20000,
      discountPaise: 2000,
      loyaltyDiscountPaise: 0,
      taxPaise: 900,
      totalPaise: 18900,
      createdAt: '2026-12-25T06:00:00.000Z',
      items: [
        { menuItemId: 'item-1', nameSnapshot: 'Latte', quantity: 1, lineTotalPaise: 20000 },
      ],
    },
    {
      id: 'ord-2',
      orderNumber: 1002,
      orderType: 'takeaway',
      tableNumber: null,
      status: 'served',
      paymentMethod: 'pay_at_counter',
      paymentStatus: 'Paid',
      upi: { chosen: false },
      subtotalPaise: 15000,
      discountPaise: 0,
      loyaltyDiscountPaise: 2500,
      taxPaise: 600,
      totalPaise: 13100,
      createdAt: '2026-12-25T08:30:00.000Z',
      items: [
        { menuItemId: 'item-1', nameSnapshot: 'Latte', quantity: 1, lineTotalPaise: 10000 },
        { menuItemId: 'item-2', nameSnapshot: 'Croissant', quantity: 1, lineTotalPaise: 5000 },
      ],
    },
  ];

  const { buffer, filename } = await buildOverviewExcelBuffer({
    cafe,
    overview,
    allOrders: [
      ...eligibleOrders,
      {
        id: 'ord-3',
        orderNumber: 1003,
        tableNumber: '07',
        status: 'cancelled',
        paymentMethod: 'pay_at_counter',
        paymentStatus: 'Pending',
        upi: { chosen: false },
        subtotalPaise: 10000,
        discountPaise: 0,
        loyaltyDiscountPaise: 0,
        taxPaise: 0,
        totalPaise: 10000,
        createdAt: '2026-12-25T09:00:00.000Z',
        items: [{ menuItemId: 'item-1', nameSnapshot: 'Latte', quantity: 1, lineTotalPaise: 10000 }],
      },
    ],
    eligibleOrders,
    refundByOrderId: new Map(),
    categoryByItemId: new Map([
      ['item-1', 'cat-1'],
      ['item-2', 'cat-2'],
    ]),
    categoryNameById: new Map([
      ['cat-1', 'Coffee'],
      ['cat-2', 'Bakery'],
    ]),
    tableUtilization: { totalTables: 10, occupiedTables: 2, availableTables: 8 },
  });

  assert.match(filename, /^willow-and-oak-report-2026-12-25_to_2026-12-25\.xlsx$/);
  assert.equal(buffer.subarray(0, 2).toString('utf8'), 'PK');

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.deepEqual(
    wb.worksheets.map((ws) => ws.name),
    ['Executive Summary', 'Daily Performance', 'Sales by Category', 'Top Selling Items', 'Order Details']
  );

  const daily = wb.getWorksheet('Daily Performance');
  assert.equal(daily.getRow(2).getCell(2).value, 2); // 2 eligible orders
  assert.equal(daily.getRow(2).getCell(7).value, 320); // ₹320.00 net sales

  const topItems = wb.getWorksheet('Top Selling Items');
  assert.equal(topItems.getRow(2).getCell(2).value, 'Latte');
  assert.equal(topItems.getRow(2).getCell(4).value, 2);

  const summaryRows = [];
  wb.getWorksheet('Executive Summary').eachRow((row) => summaryRows.push(row.values.slice(1)));
  const typeStart = summaryRows.findIndex((row) => row[0] === 'Order Type');
  assert.deepEqual(
    summaryRows.slice(typeStart + 1, typeStart + 4).map((row) => row.slice(0, 3)),
    [
      ['Table', 1, 189],
      ['Takeaway', 1, 131],
      ['Counter sale', 0, 0],
    ]
  );

  const details = wb.getWorksheet('Order Details');
  assert.equal(details.getRow(1).getCell(4).value, 'Order Type');
  assert.deepEqual([2, 3].map((n) => details.getRow(n).getCell(4).value), ['Table', 'Takeaway']);
  assert.equal(details.getRow(2).getCell(1).value, 1001);
  assert.equal(details.getRow(4).getCell(15).value, 0); // Cancelled order excluded from net revenue
  assert.equal(details.getRow(5).getCell(15).value, 320); // Total net revenue = ₹320.00
});
