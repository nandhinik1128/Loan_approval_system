import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, otpLimiter } from '../middleware/security.js';
import { asyncHandler, validate } from '../middleware/validate.js';
import { forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema } from '../validation/schemas.js';
import { getProfile, loginUser, logoutUser, registerUser, requestPasswordOtp, resetPassword } from '../services/authService.js';

const router = Router();

router.post('/register', authLimiter, validate(registerSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await registerUser(req.body));
}));

router.post('/login', authLimiter, validate(loginSchema), asyncHandler(async (req, res) => {
  res.json(await loginUser(req.body));
}));

router.post('/forgot-password', otpLimiter, validate(forgotPasswordSchema), asyncHandler(async (req, res) => {
  res.json(await requestPasswordOtp(req.body));
}));

router.post('/reset-password', otpLimiter, validate(resetPasswordSchema), asyncHandler(async (req, res) => {
  res.json(await resetPassword(req.body));
}));

router.get('/me', authenticate, asyncHandler(async (req, res) => {
  const user = await getProfile(req.user.id);
  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role
    }
  });
}));

router.post('/logout', authenticate, asyncHandler(async (req, res) => {
  await logoutUser(req.user.id);
  res.json({ message: 'Logged out successfully' });
}));

export default router;
