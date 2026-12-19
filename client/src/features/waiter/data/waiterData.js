export const WAITER_INFO = {
  brand: 'CafeFlow',
  teamLabel: 'FLOOR TEAM',
  staffName: 'Maya',
  floor: 'Main floor',
  shiftStatus: 'On shift',
  role: 'Floor Server',
  shiftHours: '8:00 am – 4:00 pm',
};

export const INITIAL_ASSISTANCE_REQUEST = {
  id: 'assist-table-08',
  table: '08',
  title: 'Table 08 needs a hand',
  subtitle: 'Guest requested assistance · 1 min ago',
  acknowledged: false,
};

export const INITIAL_WAITER_TABLES = [
  {
    id: 'table-05',
    number: '05',
    status: 'Occupied',
    detail: 'Order #1039',
    featured: true,
  },
  {
    id: 'table-06',
    number: '06',
    status: 'Available',
    detail: 'Ready for guests',
    featured: true,
  },
  {
    id: 'table-07',
    number: '07',
    status: 'Occupied',
    detail: 'Order #1041',
    featured: true,
  },
  {
    id: 'table-08',
    number: '08',
    status: 'Occupied',
    detail: 'Order #1042',
    featured: true,
  },
  {
    id: 'table-04',
    number: '04',
    status: 'Occupied',
    detail: 'Order #1039',
    featured: false,
  },
  {
    id: 'table-12',
    number: '12',
    status: 'Occupied',
    detail: 'Order #1041',
    featured: false,
  },
];

export const INITIAL_READY_ORDERS = [
  {
    id: 'ready-1041',
    orderNumber: '1041',
    table: '12',
    readyLabel: 'Ready 2 min ago',
    items: [
      { id: 'r-1041-1', quantity: 2, name: 'Avocado toast' },
      { id: 'r-1041-2', quantity: 2, name: 'Iced oat latte' },
    ],
  },
  {
    id: 'ready-1039',
    orderNumber: '1039',
    table: '04',
    readyLabel: 'Ready 1 min ago',
    items: [
      { id: 'r-1039-1', quantity: 1, name: 'Harvest bowl' },
      { id: 'r-1039-2', quantity: 1, name: 'Cappuccino' },
    ],
  },
];
