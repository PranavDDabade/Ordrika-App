export const PLATFORM_INFO = {
  brand: 'CafeFlow',
  platformName: 'CafeFlow platform',
  roleLabel: 'Super administrator',
  adminInitials: 'AC',
  adminName: 'Avery Collins',
  adminTitle: 'Platform administrator',
  referencePeriod: 'December 2026',
  systemStatus: 'System status · All healthy',
};

export const PLATFORM_NAV_ITEMS = [
  { id: 'overview', label: 'Overview', path: '/platform/overview', icon: 'overview' },
  { id: 'cafes', label: 'Cafes', path: '/platform/cafes', icon: 'cafes' },
  { id: 'subscriptions', label: 'Subscriptions', path: '/platform/subscriptions', icon: 'subscriptions' },
  { id: 'users', label: 'Users', path: '/platform/users', icon: 'users' },
  { id: 'revenue', label: 'Revenue', path: '/platform/revenue', icon: 'revenue' },
];

export const PLATFORM_KPIS = [
  {
    id: 'active-cafes',
    label: 'Active cafes',
    value: '248',
    trend: '↑ 24 this month',
  },
  {
    id: 'mrr',
    label: 'Monthly recurring revenue',
    value: '$24,560',
    trend: '↑ 18.4% vs last month',
  },
  {
    id: 'orders-month',
    label: 'Orders this month',
    value: '186.4k',
    trend: '↑ 22.6% vs last month',
  },
  {
    id: 'uptime',
    label: 'Platform uptime',
    value: '99.98%',
    trend: 'All services operational',
  },
];

export const PLATFORM_MRR_GROWTH = {
  title: 'Recurring revenue growth',
  summary: '$24,560 MRR  /  +18.4% month over month',
  rangeLabel: 'Last 12 months',
  months: [
    { month: 'Jan', heightPx: 26, mrr: '$11,420', highlighted: false },
    { month: 'Feb', heightPx: 28, mrr: '$12,180', highlighted: false },
    { month: 'Mar', heightPx: 34, mrr: '$13,240', highlighted: false },
    { month: 'Apr', heightPx: 32, mrr: '$12,960', highlighted: false },
    { month: 'May', heightPx: 40, mrr: '$14,680', highlighted: false },
    { month: 'Jun', heightPx: 46, mrr: '$15,920', highlighted: false },
    { month: 'Jul', heightPx: 52, mrr: '$17,150', highlighted: false },
    { month: 'Aug', heightPx: 58, mrr: '$18,440', highlighted: false },
    { month: 'Sep', heightPx: 62, mrr: '$19,610', highlighted: false },
    { month: 'Oct', heightPx: 68, mrr: '$20,890', highlighted: false },
    { month: 'Nov', heightPx: 76, mrr: '$22,340', highlighted: false },
    { month: 'Dec', heightPx: 84, mrr: '$24,560', highlighted: true },
  ],
};

export const RECENTLY_ONBOARDED_CAFES = [
  {
    id: 'cafe-willow',
    name: 'Willow & Oak',
    location: 'Brooklyn, NY',
    plan: 'Pro · $99/mo',
    status: 'Active',
    joined: 'Dec 18, 2026',
  },
  {
    id: 'cafe-sunday',
    name: 'Sunday Brew',
    location: 'Austin, TX',
    plan: 'Growth · $149/mo',
    status: 'Trial',
    joined: 'Dec 17, 2026',
  },
  {
    id: 'cafe-daily',
    name: 'The Daily Grind',
    location: 'Portland, OR',
    plan: 'Starter · $49/mo',
    status: 'Active',
    joined: 'Dec 16, 2026',
  },
];

export const INITIAL_PLATFORM_CAFES_SUMMARY = {
  total: 272,
  cities: 18,
  active: 248,
  trial: 18,
  attention: 6,
};

export const INITIAL_PLATFORM_CAFES = [
  {
    id: 'pc-willow',
    name: 'Willow & Oak',
    owner: 'Jamie Mitchell',
    location: 'Brooklyn, NY',
    plan: 'Pro',
    monthlyOrders: '2,548',
    status: 'Active',
  },
  {
    id: 'pc-sunday',
    name: 'Sunday Brew',
    owner: 'Sarah Kim',
    location: 'Austin, TX',
    plan: 'Growth',
    monthlyOrders: '1,240',
    status: 'Trial',
  },
  {
    id: 'pc-daily',
    name: 'The Daily Grind',
    owner: 'Noah Wilson',
    location: 'Portland, OR',
    plan: 'Starter',
    monthlyOrders: '864',
    status: 'Active',
  },
  {
    id: 'pc-fern',
    name: 'Fern & Fig',
    owner: 'Amelia Davis',
    location: 'Seattle, WA',
    plan: 'Pro',
    monthlyOrders: '1,986',
    status: 'Active',
  },
  {
    id: 'pc-common',
    name: 'Common Ground',
    owner: 'Lucas Miller',
    location: 'Denver, CO',
    plan: 'Pro',
    monthlyOrders: '1,420',
    status: 'Past due',
  },
  {
    id: 'pc-little',
    name: 'Little Ritual',
    owner: 'Emma Taylor',
    location: 'Chicago, IL',
    plan: 'Growth',
    monthlyOrders: '3,280',
    status: 'Active',
  },
];

export const INITIAL_SUBSCRIPTION_PLANS = [
  {
    id: 'plan-starter',
    name: 'Starter',
    monthlyPrice: 49,
    tagline: 'For a new neighborhood favorite.',
    features: ['QR ordering', 'Up to 10 tables', 'Essential analytics'],
    activeCafes: 72,
    featured: false,
  },
  {
    id: 'plan-pro',
    name: 'Pro',
    monthlyPrice: 99,
    tagline: 'For a cafe finding its flow.',
    features: ['Unlimited tables', 'Kitchen & waiter apps', 'Advanced reports'],
    activeCafes: 142,
    featured: true,
  },
  {
    id: 'plan-growth',
    name: 'Growth',
    monthlyPrice: 149,
    tagline: 'For teams ready for what’s next.',
    features: [
      'Everything in Pro',
      'Multi-location management',
      'Priority support',
    ],
    activeCafes: 34,
    featured: false,
  },
];

export const INITIAL_BILLING_ACTIVITY = [
  {
    id: 'INV-2026-1248',
    cafe: 'Willow & Oak',
    plan: 'Pro',
    amount: '$99.00',
    status: 'Paid',
    date: 'Dec 18',
  },
  {
    id: 'INV-2026-1247',
    cafe: 'Little Ritual',
    plan: 'Growth',
    amount: '$149.00',
    status: 'Paid',
    date: 'Dec 18',
  },
  {
    id: 'INV-2026-1246',
    cafe: 'Common Ground',
    plan: 'Pro',
    amount: '$99.00',
    status: 'Failed',
    date: 'Dec 17',
  },
];

export const INITIAL_PLATFORM_USERS_COUNTS = {
  all: 1842,
  owners: 272,
  staff: 1562,
  admins: 8,
};

export const INITIAL_PLATFORM_USERS = [
  {
    id: 'pu-jamie',
    name: 'Jamie Mitchell',
    email: 'jamie@willow.co',
    role: 'Cafe owner',
    group: 'owners',
    workspace: 'Willow & Oak',
    status: 'Active',
  },
  {
    id: 'pu-olivia',
    name: 'Olivia Chen',
    email: 'olivia@willow.co',
    role: 'Manager',
    group: 'staff',
    workspace: 'Willow & Oak',
    status: 'Active',
  },
  {
    id: 'pu-sarah',
    name: 'Sarah Kim',
    email: 'sarah@sunday.co',
    role: 'Cafe owner',
    group: 'owners',
    workspace: 'Sunday Brew',
    status: 'Active',
  },
  {
    id: 'pu-maya',
    name: 'Maya Patel',
    email: 'maya@willow.co',
    role: 'Waiter',
    group: 'staff',
    workspace: 'Willow & Oak',
    status: 'Active',
  },
  {
    id: 'pu-avery',
    name: 'Avery Collins',
    email: 'avery@cafeflow.io',
    role: 'Super admin',
    group: 'admins',
    workspace: 'CafeFlow',
    status: 'Active',
  },
  {
    id: 'pu-jordan',
    name: 'Jordan Lee',
    email: 'jordan@cafeflow.io',
    role: 'Support admin',
    group: 'admins',
    workspace: 'CafeFlow',
    status: 'Active',
  },
];

export const INITIAL_SECURITY_ACTIVITY = [
  {
    id: 'sec-1',
    event: 'Role updated · Manager',
    user: 'Olivia Chen',
    workspace: 'Willow & Oak',
    time: '12:32 pm',
  },
  {
    id: 'sec-2',
    event: 'Two-factor authentication enabled',
    user: 'Avery Collins',
    workspace: 'CafeFlow',
    time: '11:48 am',
  },
];

export const PLATFORM_REVENUE_KPIS = [
  {
    id: 'rev-mrr',
    label: 'Monthly recurring revenue',
    value: '$24,560',
    trend: '↑ 18.4% month over month',
  },
  {
    id: 'rev-arr',
    label: 'Annual run rate',
    value: '$294.7k',
    trend: 'Based on current MRR',
  },
  {
    id: 'rev-nrr',
    label: 'Net revenue retention',
    value: '108.2%',
    trend: '↑ 3.6 percentage points',
  },
  {
    id: 'rev-churn',
    label: 'Monthly churn',
    value: '1.8%',
    trend: '↓ 0.4 percentage points',
  },
];

export const MONTHLY_REVENUE_BREAKDOWN = [
  {
    id: 'rev-dec',
    period: 'December 2026',
    subscriptions: '$24,560',
    newMrr: '+$4,250',
    churnedMrr: '-$430',
    netMrr: '$24,560',
  },
  {
    id: 'rev-nov',
    period: 'November 2026',
    subscriptions: '$20,740',
    newMrr: '+$3,420',
    churnedMrr: '-$398',
    netMrr: '$20,740',
  },
  {
    id: 'rev-oct',
    period: 'October 2026',
    subscriptions: '$17,718',
    newMrr: '+$2,870',
    churnedMrr: '-$322',
    netMrr: '$17,718',
  },
];

export function exportPlatformFinancialsCsv() {
  const rows = [
    ['CafeFlow Platform Financials', PLATFORM_INFO.referencePeriod],
    [],
    ['Financial KPIs'],
    ['Metric', 'Value', 'Trend'],
    ...PLATFORM_REVENUE_KPIS.map((k) => [k.label, k.value, k.trend]),
    [],
    ['Monthly Revenue Breakdown'],
    ['Period', 'Subscriptions', 'New MRR', 'Churned MRR', 'Net MRR'],
    ...MONTHLY_REVENUE_BREAKDOWN.map((r) => [
      r.period,
      r.subscriptions,
      r.newMrr,
      r.churnedMrr,
      r.netMrr,
    ]),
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
  link.setAttribute('download', 'cafeflow-platform-financials-dec-2026.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportPlatformOverviewCsv() {
  const rows = [
    ['CafeFlow Platform Overview', PLATFORM_INFO.referencePeriod],
    [],
    ['Platform KPIs'],
    ['Metric', 'Value', 'Trend'],
    ...PLATFORM_KPIS.map((k) => [k.label, k.value, k.trend]),
    [],
    ['Recurring Revenue Growth (12 Months)'],
    ['Month', 'MRR'],
    ...PLATFORM_MRR_GROWTH.months.map((m) => [m.month, m.mrr]),
    [],
    ['Recently Onboarded Cafes'],
    ['Cafe', 'Location', 'Plan', 'Status', 'Joined'],
    ...RECENTLY_ONBOARDED_CAFES.map((c) => [
      c.name,
      c.location,
      c.plan,
      c.status,
      c.joined,
    ]),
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
  link.setAttribute('download', 'cafeflow-platform-overview-dec-2026.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
