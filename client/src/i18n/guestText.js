/**
 * Names and messages that come from the server in English, in the guest's language.
 * Names people typed themselves ("Office Team") stay as they are.
 */
const LABELS = [
  [/^Bill (\d+)$/, 'party.billN'],
  [/^Guest Bill (\d+)$/, 'party.guestBillN'],
  [/^Guest (\d+)$/, 'party.guestN'],
  [/^Open until (.+)$/, 'welcome.openUntil'],
];

const MESSAGES = [
  [/^Enter a coupon code\.$/, 'error.couponEmpty'],
  [/^This coupon code is not valid\.$/, 'error.couponInvalid'],
  [/^This coupon has expired\.$/, 'error.couponExpired'],
  [/^This coupon is not active yet\.$/, 'error.couponEarly'],
  [/^This coupon has reached its usage limit\.$/, 'error.couponUsedUp'],
  [/^Add ₹([\d.]+) more to use this coupon\.$/, 'error.couponMinimum'],
  [/^Enter a valid mobile number/, 'error.phone'],
  [/^Add a mobile number to get order updates\.$/, 'error.phoneMissing'],
  [/^Customer name is required/, 'error.name'],
  [/^Use at least (\d+) points at a time\.$/, 'error.pointsMinimum'],
  [/^You can use up to (\d+) points on this order\.$/, 'error.pointsMaximum'],
  [/^Not enough loyalty points\.$/, 'error.pointsShort'],
  [/^(?:Menu item )?"(.+)" (?:just sold out|is currently sold out|is currently unavailable)\.$/, 'error.soldOut'],
  [/^Not enough "(.+)" left\./, 'error.lowStock'],
  [/^Only \d+ × "(.+)" left\./, 'error.lowStock'],
  [/^This code is not valid or has expired\./, 'error.groupCode'],
  [/^This invitation link has expired/, 'error.invite'],
  [/bill has already been paid\. Start a new bill/, 'error.billPaid'],
  [/^Your table session has ended\./, 'error.tableEnded'],
  [/^(?:Staff are closing this table|This table is being closed)/, 'error.tableClosing'],
  [/^Staff are still checking your UPI payment\./, 'error.upiChecking'],
  [/^This cafe is closed right now/, 'error.cafeClosed'],
  [/^This cafe is currently not accepting new orders\.$/, 'error.ordersPaused'],
  [/^One order can be at most ₹([\d,]+)\.$/, 'error.orderTooLarge'],
];

function find(list, text, t) {
  for (const [pattern, key] of list) {
    const match = pattern.exec(text);
    if (match) return t(key, { n: match[1] });
  }
  return text;
}

export const guestLabel = (label, t) => find(LABELS, String(label || ''), t);

/** What went wrong, for the guest. `fallback` is already translated. */
export const guestError = (err, t, fallback = '') =>
  find(MESSAGES, String((typeof err === 'string' ? err : err?.message) || ''), t) || fallback;
