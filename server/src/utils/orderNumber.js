const LARGEST_NUMBER = 2147483647; // what the database column holds

/** Reads an order number from an address. Returns 0 for anything that can't be one. */
export function toOrderNumber(raw) {
  const text = String(raw ?? '').trim();
  const number = /^\d{1,10}$/.test(text) ? Number(text) : 0;
  return number <= LARGEST_NUMBER ? number : 0;
}
