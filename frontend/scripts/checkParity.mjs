// Proves the browser simulator and the bank-side schedule agree to the paisa: node frontend/scripts/checkParity.mjs
import * as server from '../../backend/src/utils/emi.js';
import * as client from '../src/utils/finance.js';

let checked = 0;
for (const amount of [50000, 450000, 2500000, 12345678]) {
  for (const rate of [0, 6.5, 9.2, 12.75, 24]) {
    for (const months of [6, 36, 84, 240, 360]) {
      const a = server.buildAmortizationSchedule(amount, rate, months);
      const b = client.buildAmortizationSchedule(amount, rate, months);
      if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Mismatch for ${amount}/${rate}/${months}`);
      if (server.calculateEmi(amount, rate, months) !== client.calculateEmi(amount, rate, months)) throw new Error('EMI mismatch');
      checked += 1;
    }
  }
}
console.log(`Parity OK across ${checked} scenarios`);
