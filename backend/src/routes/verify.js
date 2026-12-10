import { Router } from 'express';
import { verifyLimiter } from '../middleware/security.js';
import { asyncHandler } from '../middleware/validate.js';
import { verifySanctionLetter } from '../services/pdfService.js';

// Public (unauthenticated) endpoint behind the sanction-letter QR code. It confirms authenticity and returns
// only what a scanner needs - a masked holder name and headline terms - never contact details or risk data.

const router = Router();

router.get('/:applicationId/:seal', verifyLimiter, asyncHandler(async (req, res) => {
  const { applicationId, seal } = req.params;
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(applicationId) || !/^[a-f0-9]{64}$/.test(seal)) {
    return res.status(400).json({ valid: false, status: 'MALFORMED', message: 'This verification link is malformed.' });
  }
  const result = verifySanctionLetter(applicationId, seal);
  return res.status(result.status === 'NOT_FOUND' ? 404 : 200).json(result);
}));

export default router;
