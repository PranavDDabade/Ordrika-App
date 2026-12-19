export const KITCHEN_STATION = {
  brand: 'CafeFlow',
  stationLabel: 'KITCHEN  /  WILLOW & OAK',
  headline: 'A great service starts here.',
  avgPrepMinutes: 11,
  syncStatus: 'Connected · Orders sync automatically',
  syncMeta: 'All stations  /  Last sync just now',
};

export const ORDER_STATUSES = {
  NEW: 'new',
  ACCEPTED: 'accepted',
  PREPARING: 'preparing',
  READY: 'ready',
};

export const KITCHEN_COLUMNS = [
  {
    id: ORDER_STATUSES.NEW,
    title: 'New',
    variant: 'warning',
    actionLabel: 'Accept order',
    nextStatus: ORDER_STATUSES.ACCEPTED,
  },
  {
    id: ORDER_STATUSES.ACCEPTED,
    title: 'Accepted',
    variant: 'secondary',
    actionLabel: 'Start preparing',
    nextStatus: ORDER_STATUSES.PREPARING,
  },
  {
    id: ORDER_STATUSES.PREPARING,
    title: 'Preparing',
    variant: 'plain',
    actionLabel: 'Mark as ready',
    nextStatus: ORDER_STATUSES.READY,
  },
  {
    id: ORDER_STATUSES.READY,
    title: 'Ready',
    variant: 'secondary',
    actionLabel: 'Notify waiter',
    nextStatus: null,
  },
];

export const INITIAL_KITCHEN_ORDERS = [
  {
    id: 'order-1046',
    orderNumber: '1046',
    table: '05',
    status: ORDER_STATUSES.NEW,
    timeLabel: '12:48 pm · Just now',
    items: [
      { id: '1046-1', quantity: 2, name: 'Harvest bowl' },
      { id: '1046-2', quantity: 1, name: 'Iced oat latte' },
    ],
    noteTag: 'ALLERGY',
    noteText: 'Sesame — no tahini',
    waiterName: 'Maya',
    waiterNotified: false,
  },
  {
    id: 'order-1045',
    orderNumber: '1045',
    table: '11',
    status: ORDER_STATUSES.NEW,
    timeLabel: '12:47 pm · 1 min ago',
    items: [
      { id: '1045-1', quantity: 1, name: 'Chili egg toast' },
      { id: '1045-2', quantity: 1, name: 'Flat white' },
    ],
    noteTag: 'NOTE',
    noteText: 'Extra hot coffee',
    waiterName: 'Ethan',
    waiterNotified: false,
  },
  {
    id: 'order-1044',
    orderNumber: '1044',
    table: '02',
    status: ORDER_STATUSES.ACCEPTED,
    timeLabel: '12:45 pm · 3 min ago',
    items: [
      { id: '1044-1', quantity: 2, name: 'Avocado toast' },
      { id: '1044-2', quantity: 2, name: 'Cappuccino' },
    ],
    noteTag: 'NOTE',
    noteText: 'Eggs well done',
    waiterName: 'Maya',
    waiterNotified: false,
  },
  {
    id: 'order-1043',
    orderNumber: '1043',
    table: '06',
    status: ORDER_STATUSES.ACCEPTED,
    timeLabel: '12:44 pm · 4 min ago',
    items: [
      { id: '1043-1', quantity: 1, name: 'Harvest bowl' },
      { id: '1043-2', quantity: 1, name: 'Cold brew' },
    ],
    noteTag: 'NOTE',
    noteText: 'Dressing on the side',
    waiterName: 'Ethan',
    waiterNotified: false,
  },
  {
    id: 'order-1042',
    orderNumber: '1042',
    table: '08',
    status: ORDER_STATUSES.PREPARING,
    timeLabel: '12:42 pm · 6 min ago',
    items: [
      { id: '1042-1', quantity: 1, name: 'Avocado toast' },
      { id: '1042-2', quantity: 1, name: 'Iced oat latte' },
    ],
    noteTag: 'NOTE',
    noteText: 'No chili on toast',
    waiterName: 'Maya',
    waiterNotified: false,
  },
  {
    id: 'order-1040',
    orderNumber: '1040',
    table: '03',
    status: ORDER_STATUSES.PREPARING,
    timeLabel: '12:38 pm · 10 min ago',
    items: [
      { id: '1040-1', quantity: 2, name: 'Green goddess bowl' },
      { id: '1040-2', quantity: 1, name: 'Flat white' },
    ],
    noteTag: 'NOTE',
    noteText: 'Oat milk only',
    waiterName: 'Ethan',
    waiterNotified: false,
  },
  {
    id: 'order-1041',
    orderNumber: '1041',
    table: '12',
    status: ORDER_STATUSES.READY,
    timeLabel: 'Ready for 2 min',
    items: [
      { id: '1041-1', quantity: 2, name: 'Avocado toast' },
      { id: '1041-2', quantity: 2, name: 'Iced oat latte' },
    ],
    noteTag: 'WAITER',
    noteText: 'Maya notified',
    waiterName: 'Maya',
    waiterNotified: true,
  },
  {
    id: 'order-1039',
    orderNumber: '1039',
    table: '04',
    status: ORDER_STATUSES.READY,
    timeLabel: 'Ready for 1 min',
    items: [
      { id: '1039-1', quantity: 1, name: 'Harvest bowl' },
      { id: '1039-2', quantity: 1, name: 'Cappuccino' },
    ],
    noteTag: 'WAITER',
    noteText: 'Ethan notified',
    waiterName: 'Ethan',
    waiterNotified: true,
  },
];

export function playKitchenNotificationSound() {
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (frequency, startOffset, duration) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.14);
    playTone(880.0, 0.11, 0.18);

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore autoplay or Web Audio errors silently when blocked by browser policy
  }
}
