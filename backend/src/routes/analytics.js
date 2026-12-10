import { Router } from 'express';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/validate.js';
import { portfolioOverview } from '../services/analyticsService.js';
import { MODEL_METADATA } from '../ml/scoringModel.js';

const router = Router();

router.get('/overview', authenticate, authorizeRoles('admin', 'financier'), asyncHandler(async (_req, res) => {
  res.json({ overview: portfolioOverview(), model: MODEL_METADATA });
}));

export default router;
