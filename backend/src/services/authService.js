import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { HttpError } from '../middleware/validate.js';
import { comparePassword, createUser, findUserByEmail, findUserById, updateUser } from './store.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

const maskEmail = (email) => email.replace(/(^.).*(@.*$)/, '$1***$2');
const hashOtp = (userId, otp) => crypto.createHmac('sha256', env.jwtSecret).update(`${userId}:${otp}`).digest('hex');

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// A real bcrypt hash of a random string: compared against when the e-mail is unknown so that
// "no such user" and "wrong password" take the same time and cannot be told apart by timing.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), env.bcryptRounds);

export async function registerUser(payload) {
  const { inviteCode, ...profile } = payload;

  // SECURITY: the old code spread the raw request body into the user record, so anyone could POST role=admin.
  // Applicants self-register; admin / financier accounts need the staff invite code issued out-of-band.
  if (profile.role !== 'applicant') {
    if (!env.staffInviteCode || !inviteCode || !safeEqual(inviteCode, env.staffInviteCode)) {
      throw new HttpError(403, 'A valid staff invite code is required to create an admin or financier account.');
    }
  }

  const existing = await findUserByEmail(profile.email);
  if (existing) {
    throw new HttpError(409, 'An account with this email already exists');
  }

  const user = await createUser({ name: profile.name, email: profile.email, phone: profile.phone, password: profile.password, role: profile.role });
  return buildSession(user);
}

export async function loginUser({ email, password }) {
  const user = await findUserByEmail(email);

  if (user?.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    throw new HttpError(423, 'Too many failed attempts. This account is locked for a few minutes.');
  }

  const isMatch = await comparePassword(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !isMatch) {
    if (user) {
      const failedLogins = user.failedLogins + 1;
      const locked = failedLogins >= MAX_FAILED_LOGINS;
      await updateUser(user.id, {
        failedLogins: locked ? 0 : failedLogins,
        lockedUntil: locked ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000) : user.lockedUntil
      });
    }
    throw new HttpError(401, 'Invalid email or password');
  }

  if (user.failedLogins || user.lockedUntil) {
    await updateUser(user.id, { failedLogins: 0, lockedUntil: null });
  }
  return buildSession(user);
}

export async function requestPasswordOtp({ email }) {
  const user = await findUserByEmail(email);
  const response = { message: `If an account exists for ${maskEmail(email)}, a one-time code has been sent.` };

  // Same response whether or not the account exists (prevents account enumeration).
  if (!user) return response;

  const otp = String(crypto.randomInt(100000, 1000000));
  await updateUser(user.id, {
    otpHash: hashOtp(user.id, otp),
    otpExpiresAt: new Date(Date.now() + OTP_TTL_MS),
    otpAttempts: 0
  });

  // In production the code would go out through an SMS / e-mail provider. Demo mode surfaces it so the flow is testable.
  if (env.demoMode) response.otpForDemo = otp;
  return response;
}

export async function resetPassword({ email, otp, newPassword }) {
  const user = await findUserByEmail(email);
  const invalid = new HttpError(400, 'Invalid or expired OTP');

  if (!user || !user.otpHash || !user.otpExpiresAt || new Date(user.otpExpiresAt).getTime() < Date.now() || user.otpAttempts >= MAX_OTP_ATTEMPTS) {
    throw invalid;
  }

  if (!safeEqual(user.otpHash, hashOtp(user.id, otp))) {
    await updateUser(user.id, { otpAttempts: user.otpAttempts + 1 });
    throw invalid;
  }

  await updateUser(user.id, {
    passwordHash: await bcrypt.hash(newPassword, env.bcryptRounds),
    otpHash: null,
    otpExpiresAt: null,
    otpAttempts: 0,
    failedLogins: 0,
    lockedUntil: null,
    passwordResetAt: new Date(),
    tokenVersion: user.tokenVersion + 1 // every session issued before the reset stops working
  });

  return { message: 'Password updated successfully' };
}

export async function logoutUser(userId) {
  const user = await findUserById(userId);
  if (user) await updateUser(user.id, { tokenVersion: user.tokenVersion + 1 });
}

export async function getProfile(userId) {
  return findUserById(userId);
}

function buildSession(user) {
  const token = jwt.sign({ role: user.role, email: user.email, tv: user.tokenVersion }, env.jwtSecret, {
    subject: String(user.id),
    expiresIn: env.jwtExpiresIn,
    algorithm: 'HS256'
  });

  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role
    }
  };
}
