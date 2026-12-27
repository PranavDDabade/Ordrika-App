import avocadoToastImg from '../../../assets/images/dishes/avocado-toast.webp';
import icedOatLatteImg from '../../../assets/images/dishes/iced-oat-latte.webp';
import harvestBowlImg from '../../../assets/images/dishes/harvest-bowl.webp';

export const ADMIN_CAFE = {
  brand: 'CafeFlow',
  name: 'Willow & Oak',
  location: 'Brooklyn, New York',
  plan: 'Pro plan · Manage plan',
  ownerInitials: 'JM',
  ownerName: 'Jamie Mitchell',
  ownerGreeting: 'Good afternoon, Jamie',
  ownerSubtitle: 'Here’s what’s brewing at Willow & Oak today.',
  ownerRole: 'Cafe owner',
  referenceDate: 'Friday, Dec 18',
};

export const ADMIN_NAV_ITEMS = [
  { id: 'overview', label: 'Overview', path: '/admin/dashboard', icon: 'overview' },
  { id: 'counter', label: 'Counter', path: '/admin/counter', icon: 'counter' },
  { id: 'live-orders', label: 'Live orders', path: '/admin/orders', icon: 'orders' },
  { id: 'menu', label: 'Menu', path: '/admin/menu', icon: 'menu' },
  { id: 'categories', label: 'Categories', path: '/admin/categories', icon: 'menu' },
  { id: 'tables', label: 'Tables', path: '/admin/tables', icon: 'tables' },
  { id: 'qr-codes', label: 'QR codes', path: '/admin/qr-codes', icon: 'tables' },
  { id: 'staff', label: 'Staff', path: '/admin/staff', icon: 'people' },
  { id: 'offers', label: 'Offers', path: '/admin/offers', icon: 'offers' },
  { id: 'reports', label: 'Reports', path: '/admin/reports', icon: 'analytics' },
  { id: 'subscription', label: 'Subscription', path: '/subscription', icon: 'subscription' },
  { id: 'settings', label: 'Settings', path: '/admin/settings', icon: 'settings' },
];

export const KPI_METRICS = [
  {
    id: 'revenue',
    label: 'Today’s revenue',
    value: '$2,486.50',
    trend: '↑ 12.8% vs yesterday',
  },
  {
    id: 'orders',
    label: 'Orders placed',
    value: '148',
    trend: '↑ 18 orders vs yesterday',
  },
  {
    id: 'avg-order',
    label: 'Average order',
    value: '$16.80',
    trend: '↑ 4.2% vs yesterday',
  },
  {
    id: 'tables',
    label: 'Tables occupied',
    value: '12 / 18',
    trend: '6 tables available',
  },
];

export const REVENUE_OVERVIEW = {
  title: 'Revenue overview',
  total: '$2,486.50',
  legend: 'Revenue   ● Today   ○ Yesterday',
  columns: [
    { hour: '8a', heightPx: 32, amount: '$184.00', highlighted: false },
    { hour: '9a', heightPx: 46, amount: '$268.50', highlighted: false },
    { hour: '10a', heightPx: 56, amount: '$324.00', highlighted: false },
    { hour: '11a', heightPx: 44, amount: '$256.00', highlighted: false },
    { hour: '12p', heightPx: 88, amount: '$512.00', highlighted: false },
    { hour: '1p', heightPx: 72, amount: '$418.00', highlighted: false },
    { hour: '2p', heightPx: 64, amount: '$372.00', highlighted: true },
    { hour: '3p', heightPx: 48, amount: '$152.00', highlighted: false },
  ],
};

export const TOP_MENU_ITEMS = [
  { id: 'avocado-toast', name: 'Avocado toast', stats: '42 sold · $525' },
  { id: 'iced-oat-latte', name: 'Iced oat latte', stats: '38 sold · $209' },
  { id: 'harvest-bowl', name: 'Harvest bowl', stats: '26 sold · $364' },
];

export const RECENT_ORDERS = [
  {
    id: '#1042',
    table: '08',
    items: '2 items',
    total: '$19.44',
    status: 'Preparing',
  },
  {
    id: '#1041',
    table: '12',
    items: '4 items',
    total: '$42.12',
    status: 'Ready to serve',
  },
  {
    id: '#1040',
    table: '03',
    items: '3 items',
    total: '$28.08',
    status: 'Completed',
  },
];

export const INITIAL_ADMIN_MENU_COUNTS = {
  all: 24,
  breakfast: 8,
  coffee: 10,
  bowls: 6,
};

export const ADMIN_DISH_IMAGES = {
  toast: avocadoToastImg,
  coffee: icedOatLatteImg,
  bowl: harvestBowlImg,
};

export const INITIAL_ADMIN_MENU_ITEMS = [
  {
    id: 'menu-avocado-toast',
    name: 'Avocado toast',
    price: 12.5,
    category: 'Breakfast',
    status: 'Available',
    image: avocadoToastImg,
  },
  {
    id: 'menu-iced-oat-latte',
    name: 'Iced oat latte',
    price: 5.5,
    category: 'Coffee',
    status: 'Available',
    image: icedOatLatteImg,
  },
  {
    id: 'menu-harvest-bowl',
    name: 'Harvest bowl',
    price: 14.0,
    category: 'Bowls',
    status: 'Available',
    image: harvestBowlImg,
  },
  {
    id: 'menu-vanilla-cold-brew',
    name: 'Vanilla cold brew',
    price: 5.5,
    category: 'Coffee',
    status: 'Available',
    image: icedOatLatteImg,
  },
  {
    id: 'menu-green-goddess-bowl',
    name: 'Green goddess bowl',
    price: 14.0,
    category: 'Bowls',
    status: 'Available',
    image: harvestBowlImg,
  },
  {
    id: 'menu-chili-egg-toast',
    name: 'Chili egg toast',
    price: 12.5,
    category: 'Breakfast',
    status: 'Sold out',
    image: avocadoToastImg,
  },
];

export const INITIAL_QR_TABLES = [
  {
    id: 'qr-08',
    tableNumber: '08',
    label: 'Table 08 · Main floor',
    tableName: 'Table 08',
    destination: 'willow.cafeflow.app / table / 08',
    status: 'Active',
    scansToday: 24,
    lastGenerated: 'Dec 10, 2026',
  },
  {
    id: 'qr-09',
    tableNumber: '09',
    label: 'Table 09 · Main floor',
    tableName: 'Table 09',
    destination: 'willow.cafeflow.app / table / 09',
    status: 'Active',
    scansToday: 18,
    lastGenerated: 'Dec 10, 2026',
  },
];

export const QR_PRINT_FORMATS = [
  'Table tent · A6',
  'Table sticker · 8×8 cm',
  'Counter stand · A5',
];

export const QR_BRAND_COLORS = [
  { id: 'forest', label: 'Forest green · #173F35', hex: '#173F35' },
  { id: 'amber', label: 'Warm amber · #E99A45', hex: '#E99A45' },
  { id: 'charcoal', label: 'Charcoal · #242A27', hex: '#242A27' },
];

export const INITIAL_ADMIN_TABLES = [
  { id: 't-01', number: '01', seats: 2, area: 'Main floor', status: 'Occupied', detail: 'Order #1035 · 14 min', orderId: '#1035' },
  { id: 't-02', number: '02', seats: 4, area: 'Main floor', status: 'Occupied', detail: 'Order #1036 · 14 min', orderId: '#1036' },
  { id: 't-03', number: '03', seats: 2, area: 'Main floor', status: 'Available', detail: 'Ready for guests', orderId: null },
  { id: 't-04', number: '04', seats: 4, area: 'Main floor', status: 'Occupied', detail: 'Order #1038 · 14 min', orderId: '#1038' },
  { id: 't-05', number: '05', seats: 2, area: 'Main floor', status: 'Occupied', detail: 'Order #1039 · 14 min', orderId: '#1039' },
  { id: 't-06', number: '06', seats: 4, area: 'Main floor', status: 'Available', detail: 'Ready for guests', orderId: null },
  { id: 't-07', number: '07', seats: 2, area: 'Main floor', status: 'Occupied', detail: 'Order #1041 · 14 min', orderId: '#1041' },
  { id: 't-08', number: '08', seats: 4, area: 'Main floor', status: 'Occupied', detail: 'Order #1042 · 14 min', orderId: '#1042' },
  { id: 't-09', number: '09', seats: 2, area: 'Main floor', status: 'Available', detail: 'Ready for guests', orderId: null },
  { id: 't-10', number: '10', seats: 4, area: 'Main floor', status: 'Occupied', detail: 'Order #1044 · 14 min', orderId: '#1044' },
  { id: 't-11', number: '11', seats: 2, area: 'Main floor', status: 'Occupied', detail: 'Order #1045 · 14 min', orderId: '#1045' },
  { id: 't-12', number: '12', seats: 4, area: 'Main floor', status: 'Available', detail: 'Ready for guests', orderId: null },
  { id: 't-13', number: '13', seats: 2, area: 'Patio', status: 'Occupied', detail: 'Order #1047 · 9 min', orderId: '#1047' },
  { id: 't-14', number: '14', seats: 4, area: 'Patio', status: 'Occupied', detail: 'Order #1048 · 7 min', orderId: '#1048' },
  { id: 't-15', number: '15', seats: 2, area: 'Patio', status: 'Available', detail: 'Ready for guests', orderId: null },
  { id: 't-16', number: '16', seats: 4, area: 'Patio', status: 'Occupied', detail: 'Order #1049 · 5 min', orderId: '#1049' },
  { id: 't-17', number: '17', seats: 2, area: 'Patio', status: 'Available', detail: 'Ready for guests', orderId: null },
  { id: 't-18', number: '18', seats: 4, area: 'Patio', status: 'Occupied', detail: 'Order #1050 · 3 min', orderId: '#1050' },
];

export const INITIAL_ADMIN_CATEGORIES = [
  {
    id: 'cat-breakfast',
    name: 'Breakfast & brunch',
    itemsCount: 8,
    visibility: 'Published',
  },
  {
    id: 'cat-coffee',
    name: 'Coffee & espresso',
    itemsCount: 10,
    visibility: 'Published',
  },
  {
    id: 'cat-bowls',
    name: 'Bowls & salads',
    itemsCount: 6,
    visibility: 'Published',
  },
  {
    id: 'cat-seasonal',
    name: 'Seasonal specials',
    itemsCount: 0,
    visibility: 'Hidden',
  },
];

export const INITIAL_ADMIN_STAFF_COUNTS = {
  managers: 2,
  kitchen: 4,
  waiters: 6,
};

export const INITIAL_ADMIN_STAFF = [
  {
    id: 'staff-jamie',
    name: 'Jamie Mitchell',
    email: 'jamie@willow.co',
    role: 'Owner',
    status: 'Active',
  },
  {
    id: 'staff-olivia',
    name: 'Olivia Chen',
    email: 'olivia@willow.co',
    role: 'Manager',
    status: 'Active',
  },
  {
    id: 'staff-marco',
    name: 'Marco Rossi',
    email: 'marco@willow.co',
    role: 'Kitchen',
    status: 'On shift',
  },
  {
    id: 'staff-maya',
    name: 'Maya Patel',
    email: 'maya@willow.co',
    role: 'Waiter',
    status: 'On shift',
  },
  {
    id: 'staff-ethan',
    name: 'Ethan Brooks',
    email: 'ethan@willow.co',
    role: 'Waiter',
    status: 'Invite pending',
  },
];

export const REPORT_PRESETS = {
  'this-month': {
    id: 'this-month',
    badge: 'This month',
    rangeLabel: 'Dec 1 – Dec 18, 2026  ·  All payment methods',
    kpis: [
      { id: 'net-sales', label: 'Net sales', value: '$42,860', trend: '↑ 16.2% vs last month' },
      { id: 'orders', label: 'Orders', value: '2,548', trend: '↑ 214 vs last month' },
      { id: 'avg-prep', label: 'Avg. preparation', value: '11 min', trend: '↓ 2 min faster' },
      { id: 'repeat-guests', label: 'Repeat guests', value: '34.8%', trend: '↑ 4.1 percentage points' },
    ],
    salesByCategory: [
      { id: 'cat-1', category: 'Breakfast & brunch', units: '1,024', gross: '$18,432', share: '43.0%', trend: '↑ 18.2%' },
      { id: 'cat-2', category: 'Coffee & espresso', units: '1,286', gross: '$11,574', share: '27.0%', trend: '↑ 12.4%' },
      { id: 'cat-3', category: 'Bowls & salads', units: '682', gross: '$12,854', share: '30.0%', trend: '↑ 16.1%' },
    ],
    dailyPerformance: [
      { id: 'd-18', date: 'Dec 18, 2026', orders: '148', netSales: '$2,486.50', refunds: '$0.00', avgOrder: '$16.80' },
      { id: 'd-17', date: 'Dec 17, 2026', orders: '130', netSales: '$2,204.90', refunds: '$12.50', avgOrder: '$16.96' },
      { id: 'd-16', date: 'Dec 16, 2026', orders: '142', netSales: '$2,312.40', refunds: '$0.00', avgOrder: '$16.28' },
    ],
  },
  'last-7-days': {
    id: 'last-7-days',
    badge: 'Last 7 days',
    rangeLabel: 'Dec 12 – Dec 18, 2026  ·  All payment methods',
    kpis: [
      { id: 'net-sales', label: 'Net sales', value: '$16,420', trend: '↑ 9.4% vs prior 7 days' },
      { id: 'orders', label: 'Orders', value: '976', trend: '↑ 82 vs prior 7 days' },
      { id: 'avg-prep', label: 'Avg. preparation', value: '11 min', trend: '↓ 1 min faster' },
      { id: 'repeat-guests', label: 'Repeat guests', value: '36.2%', trend: '↑ 2.4 percentage points' },
    ],
    salesByCategory: [
      { id: 'cat-1', category: 'Breakfast & brunch', units: '392', gross: '$7,060', share: '43.0%', trend: '↑ 11.2%' },
      { id: 'cat-2', category: 'Coffee & espresso', units: '496', gross: '$4,433', share: '27.0%', trend: '↑ 8.7%' },
      { id: 'cat-3', category: 'Bowls & salads', units: '264', gross: '$4,927', share: '30.0%', trend: '↑ 10.5%' },
    ],
    dailyPerformance: [
      { id: 'd-18', date: 'Dec 18, 2026', orders: '148', netSales: '$2,486.50', refunds: '$0.00', avgOrder: '$16.80' },
      { id: 'd-17', date: 'Dec 17, 2026', orders: '130', netSales: '$2,204.90', refunds: '$12.50', avgOrder: '$16.96' },
      { id: 'd-16', date: 'Dec 16, 2026', orders: '142', netSales: '$2,312.40', refunds: '$0.00', avgOrder: '$16.28' },
    ],
  },
};

export function exportReportsCsv(preset = REPORT_PRESETS['this-month']) {
  const rows = [
    ['CafeFlow Reports', ADMIN_CAFE.name, preset.badge, preset.rangeLabel],
    [],
    ['Summary KPIs'],
    ['Metric', 'Value', 'Trend'],
    ...preset.kpis.map((k) => [k.label, k.value, k.trend]),
    [],
    ['Sales by category'],
    ['Category', 'Units sold', 'Gross sales', 'Share', 'Trend'],
    ...preset.salesByCategory.map((c) => [c.category, c.units, c.gross, c.share, c.trend]),
    [],
    ['Daily performance'],
    ['Date', 'Orders', 'Net sales', 'Refunds', 'Avg. order'],
    ...preset.dailyPerformance.map((d) => [d.date, d.orders, d.netSales, d.refunds, d.avgOrder]),
  ];

  const csvContent = rows
    .map((row) =>
      row
        .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
        .join(',')
    )
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `cafeflow-reports-${preset.id}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const INITIAL_LIVE_ORDER_SUMMARY = {
  activeOrders: 18,
  tablesCount: 12,
  newCount: 4,
  preparingCount: 9,
  readyCount: 5,
  avgPrepMinutes: 11,
};

export const INITIAL_LIVE_ORDERS = [
  {
    id: '1046',
    orderLabel: '#1046 · 12:48',
    table: '05',
    itemsCount: '3 items',
    amount: '$32.40',
    status: 'New',
    lineItems: ['2 × Harvest bowl', '1 × Iced oat latte'],
    note: 'ALLERGY: Sesame — no tahini',
  },
  {
    id: '1045',
    orderLabel: '#1045 · 12:47',
    table: '11',
    itemsCount: '2 items',
    amount: '$18.36',
    status: 'New',
    lineItems: ['1 × Chili egg toast', '1 × Flat white'],
    note: 'NOTE: Extra hot coffee',
  },
  {
    id: '1044',
    orderLabel: '#1044 · 12:45',
    table: '02',
    itemsCount: '4 items',
    amount: '$46.98',
    status: 'Accepted',
    lineItems: ['2 × Avocado toast', '2 × Cappuccino'],
    note: 'NOTE: Eggs well done',
  },
  {
    id: '1043',
    orderLabel: '#1043 · 12:44',
    table: '06',
    itemsCount: '2 items',
    amount: '$24.84',
    status: 'Preparing',
    lineItems: ['1 × Harvest bowl', '1 × Cold brew'],
    note: 'NOTE: Dressing on the side',
  },
  {
    id: '1042',
    orderLabel: '#1042 · 12:42',
    table: '08',
    itemsCount: '2 items',
    amount: '$19.44',
    status: 'Preparing',
    lineItems: ['1 × Avocado toast', '1 × Iced oat latte'],
    note: 'NOTE: No chili on toast',
  },
  {
    id: '1041',
    orderLabel: '#1041 · 12:40',
    table: '12',
    itemsCount: '4 items',
    amount: '$42.12',
    status: 'Ready',
    lineItems: ['2 × Avocado toast', '2 × Iced oat latte'],
    note: 'WAITER: Maya notified',
  },
];

export function exportDashboardCsv() {
  const rows = [
    ['CafeFlow Daily Overview Report', ADMIN_CAFE.name, ADMIN_CAFE.referenceDate],
    [],
    ['KPI Metrics'],
    ['Metric', 'Value', 'Trend'],
    ...KPI_METRICS.map((m) => [m.label, m.value, m.trend]),
    [],
    ['Hourly Revenue'],
    ['Hour', 'Revenue'],
    ...REVENUE_OVERVIEW.columns.map((c) => [c.hour, c.amount]),
    [],
    ['Today’s Favorites'],
    ['Item', 'Performance'],
    ...TOP_MENU_ITEMS.map((i) => [i.name, i.stats]),
    [],
    ['Recent Orders'],
    ['Order', 'Table', 'Items', 'Total', 'Status'],
    ...RECENT_ORDERS.map((o) => [o.id, o.table, o.items, o.total, o.status]),
  ];

  const csvContent = rows
    .map((row) =>
      row
        .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
        .join(',')
    )
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'cafeflow-willow-and-oak-overview-2026-12-18.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const INITIAL_ADMIN_SETTINGS = {
  profile: {
    cafeName: 'Willow & Oak',
    publicUrl: 'willow.cafeflow.app',
    contactEmail: 'hello@willowandoak.co',
    address: '128 Atlantic Ave, Brooklyn, NY 11201',
    timezone: 'America / New York (EST)',
  },
  preferences: [
    {
      id: 'accept-orders',
      title: 'Accept new orders',
      enabled: true,
      onText: 'On · Customers can place orders',
      offText: 'Off · Ordering temporarily paused',
    },
    {
      id: 'table-service',
      title: 'Table service',
      enabled: true,
      onText: 'On · Deliver orders to tables',
      offText: 'Off · Counter pickup only',
    },
    {
      id: 'guest-checkout',
      title: 'Guest checkout',
      enabled: true,
      onText: 'On · No account required',
      offText: 'Off · Guest details required',
    },
    {
      id: 'kitchen-auto-accept',
      title: 'Kitchen auto-accept',
      enabled: false,
      onText: 'On · Orders enter preparing automatically',
      offText: 'Off · Staff review new orders',
    },
  ],
  hours: {
    weekday: '7:00 am – 8:00 pm',
    weekend: '8:00 am – 9:00 pm',
  },
};

export const SETTINGS_TIMEZONES = [
  'America / New York (EST)',
  'America / Chicago (CST)',
  'America / Los Angeles (PST)',
  'Europe / London (GMT)',
  'Asia / Kolkata (IST)',
];
