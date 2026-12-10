// Verhoeff checksum - the check-digit scheme behind the 12-digit Aadhaar number.
// A random 12-digit number passes with probability 1/10, so this cheaply rejects typos and fabricated IDs.

const d = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];

const p = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];

const inv = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

export function verhoeffIsValid(numberString) {
  if (!/^\d+$/.test(numberString)) return false;
  let c = 0;
  const digits = numberString.split('').reverse().map(Number);
  digits.forEach((digit, index) => {
    c = d[c][p[index % 8][digit]];
  });
  return c === 0;
}

export function verhoeffCheckDigit(numberString) {
  let c = 0;
  const digits = numberString.split('').reverse().map(Number);
  digits.forEach((digit, index) => {
    c = d[c][p[(index + 1) % 8][digit]];
  });
  return String(inv[c]);
}

export const isValidAadhaar = (value) => /^[2-9]\d{11}$/.test(value) && verhoeffIsValid(value);
