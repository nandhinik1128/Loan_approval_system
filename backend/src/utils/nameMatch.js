// Fuzzy person-name matching for KYC cross-validation (form input vs OCR text).
// Handles case, punctuation, honorifics, token order ("SHARMA ANANYA"), initials ("A SHARMA") and OCR typos.

const HONORIFICS = new Set(['MR', 'MRS', 'MS', 'MISS', 'DR', 'SHRI', 'SMT', 'SRI', 'KUM', 'KUMARI', 'MASTER']);

export function normalizeName(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token && !HONORIFICS.has(token));
}

export function jaroWinkler(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatches = new Array(a.length).fill(false);
  const bMatches = new Array(b.length).fill(false);
  let matches = 0;

  for (let i = 0; i < a.length; i += 1) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, b.length);
    for (let j = start; j < end; j += 1) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = true;
      bMatches[j] = true;
      matches += 1;
      break;
    }
  }

  if (!matches) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k += 1;
    if (a[i] !== b[k]) transpositions += 1;
    k += 1;
  }

  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

function tokenScore(a, b) {
  if (a === b) return 1;
  if ((a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))) return 0.85; // initial vs full name
  return jaroWinkler(a, b);
}

// Returns 0..1. Every token of the shorter name must find a partner in the longer one (greedy best-match, order-free).
export function nameSimilarity(left, right) {
  const a = normalizeName(left);
  const b = normalizeName(right);
  if (!a.length || !b.length) return 0;

  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const used = new Set();
  let total = 0;

  for (const token of short) {
    let best = 0;
    let bestIndex = -1;
    long.forEach((candidate, index) => {
      if (used.has(index)) return;
      const score = tokenScore(token, candidate);
      if (score > best) {
        best = score;
        bestIndex = index;
      }
    });
    if (bestIndex >= 0) used.add(bestIndex);
    total += best;
  }

  const coverage = short.length / long.length;
  const base = total / short.length;
  // Missing middle/last names reduce confidence a little, but never below 85% of the token score.
  return Number((base * (0.85 + 0.15 * coverage)).toFixed(3));
}

export function classifyNameMatch(score) {
  if (score >= 0.88) return 'match';
  if (score >= 0.65) return 'partial';
  return 'mismatch';
}
