export const GROUP_CODE_LENGTH = 8;

/** What a guest typed or pasted, as a code: capitals, without spaces or dashes. */
export function cleanGroupCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, GROUP_CODE_LENGTH);
}

/** Codes never contain O, 0, I or 1. */
export function isGroupCode(code) {
  return /^[A-HJ-NP-Z2-9]{8}$/.test(code);
}
