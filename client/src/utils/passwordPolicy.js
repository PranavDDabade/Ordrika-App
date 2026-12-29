/**
 * What a new password must look like. Length does the work: no rule about capitals or symbols, only
 * the passwords everyone tries first are refused. Existing passwords keep working.
 * The browser has the same file; a test in the root folder keeps the two equal.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`;

const TOO_COMMON = 'This password is too easy to guess. Try a few unrelated words together.';

// Words people build passwords around: "password123" and "P@ssw0rd2026!" are both "password"
const COMMON_WORDS = new Set(
  `password passwords passw passwort pass passcode mypassword newpassword secret letmein welcome login
  admin administrator root user guest test testing tester default changeme master super superman batman
  qwerty qwertyuiop qwertyui asdfgh asdfghjkl asdf zxcvbn zxcvbnm qazwsx qazwsxedc iloveyou loveyou love
  lovely sunshine princess dragon monkey football baseball cricket shadow michael jordan hunter killer
  trustno computer internet samsung google facebook whatsapp instagram india indian bharat mumbai delhi
  pune bangalore bengaluru krishna ganesh shivaji sairam jaimatadi hanuman abc abcd abcde abcdef abcdefg
  abcdefgh abcdefghi abcdefghij hello helloworld freedom whatever starwars pokemon charlie donald ashley
  cafe cafeflow ordrika coffee coffeeshop restaurant kitchen waiter manager owner staff chai food hotel menu
  money business company office summer winter spring monsoon diwali family friends forever`
    .split(/\s+/)
    .filter(Boolean)
);
const SEQUENCES = ['01234567890123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1q2w3e4r5t6y7u8i9o0p', 'qazwsxedcrfvtgbyhnujmikolp'];
const LOOKALIKES = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

/** Removes runs of four or more neighbours such as "1234", "hgfe" and "qwerty". */
function withoutSequences(text) {
  let rest = '';
  for (let i = 0; i < text.length; ) {
    let run = 1;
    for (const line of SEQUENCES) {
      for (const row of [line, [...line].reverse().join('')]) {
        let length = 2;
        while (i + length <= text.length && row.includes(text.slice(i, i + length))) length += 1;
        run = Math.max(run, length - 1);
      }
    }
    if (run < 4) {
      rest += text[i];
      i += 1;
    } else {
      i += run;
    }
  }
  return rest;
}

function isGuessable(password, personal) {
  const lower = password.toLowerCase().replace(/\s+/g, '');
  if (new Set(lower).size < 5) return true; // "aaaaaaaaaa", "1212121212"
  if (/^\d+$/.test(lower) && lower.length < 14) return true; // phone numbers and dates
  if (withoutSequences(lower).length < 4) return true;

  const plain = lower.replace(/[^a-z]/g, '');
  const lookalike = [...lower.replace(/[^a-z]+$/, '')]
    .map((c) => LOOKALIKES[c] || c)
    .join('')
    .replace(/[^a-z]/g, '');
  for (const letters of [plain, lookalike]) {
    if (COMMON_WORDS.has(letters)) return true;
    // The same word again: "passwordpassword"
    const half = letters.slice(0, letters.length / 2);
    if (half && half + half === letters && COMMON_WORDS.has(half)) return true;
  }
  return personal.some((value) => {
    const word = String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const letters = lower.replace(/[^a-z0-9]/g, '');
    return word.length >= 4 && letters.includes(word) && letters.replace(word, '').length < 5;
  });
}

/**
 * Says what is wrong with a new password, or returns ''. `personal` holds words others know about
 * the person: their email address, their name and the cafe's name.
 */
export function passwordProblem(password, { email = '', personal = [] } = {}) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`;
  }
  if (!password.trim()) return 'Password cannot be only spaces.';
  const known = [email, String(email).split('@')[0], ...personal];
  return isGuessable(password, known) ? TOO_COMMON : '';
}
