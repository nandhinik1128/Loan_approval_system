import { z } from 'zod';

// Single source of truth for request validation. Every route parses its input through one of these schemas,
// so handlers only ever see typed, range-checked, whitelisted data (unknown keys are stripped, not trusted).

const money = (label, { min = 0, max = 1_000_000_000 } = {}) =>
  z.coerce.number({ invalid_type_error: `${label} must be a number` }).finite().min(min, `${label} must be at least ${min}`).max(max, `${label} is too large`);

export const LOAN_TYPES = ['home-loan', 'personal-loan', 'vehicle-loan', 'business-loan', 'education-loan', 'gold-loan', 'mortgage-loan', 'agricultural-loan'];
export const EMPLOYMENT_TYPES = ['salaried', 'self-employed'];

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((value) => !Number.isNaN(new Date(value).getTime()) && new Date(value) < new Date(), 'Date of birth must be a valid past date');

const cleanName = z.string().trim().min(2, 'Name is too short').max(80, 'Name is too long').regex(/^[\p{L}][\p{L}\s.'-]*$/u, 'Name contains invalid characters');

export const identityDetailsSchema = z
  .object({
    aadhaarName: cleanName.optional(),
    panName: cleanName.optional(),
    dateOfBirth: isoDate.optional()
  })
  .strip();

export const loanInputSchema = z.object({
  loanType: z.enum(LOAN_TYPES),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  requestedAmount: money('Requested amount', { min: 10000, max: 1_000_000_000 }),
  monthlyIncome: money('Monthly income', { min: 0, max: 100_000_000 }),
  monthlyObligations: money('Monthly obligations', { min: 0, max: 100_000_000 }).default(0),
  creditScore: z.coerce.number().int().min(300, 'Credit score must be between 300 and 900').max(900, 'Credit score must be between 300 and 900'),
  tenureMonths: z.coerce.number().int().min(6).max(360),
  interestRate: money('Interest rate', { min: 1, max: 40 }).default(10),
  propertyValue: money('Property value', { min: 0, max: 10_000_000_000 }).default(0)
});

export const createApplicationSchema = loanInputSchema.extend({
  identityDetails: identityDetailsSchema.default({})
});

export const simulateSchema = loanInputSchema.extend({
  dateOfBirth: isoDate.optional()
});

export const registerSchema = z.object({
  name: cleanName,
  email: z.string().trim().toLowerCase().email().max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s]{7,15}$/, 'Phone number looks invalid')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128)
    .regex(/[a-z]/, 'Password needs a lowercase letter')
    .regex(/[A-Z]/, 'Password needs an uppercase letter')
    .regex(/\d/, 'Password needs a digit')
    .regex(/[^A-Za-z0-9]/, 'Password needs a symbol'),
  role: z.enum(['applicant', 'admin', 'financier']).default('applicant'),
  inviteCode: z.string().max(64).optional()
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128)
});

export const forgotPasswordSchema = z.object({ email: z.string().trim().toLowerCase().email() });

export const resetPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  otp: z.string().regex(/^\d{6}$/, 'OTP must be 6 digits'),
  newPassword: registerSchema.shape.password
});

export const adminReviewSchema = z.object({
  adminRecommendation: z.enum(['APPROVE', 'CONDITIONAL APPROVE', 'REJECT']),
  flaggedDocuments: z.array(z.string().max(80)).max(60).default([]),
  mismatchedDocuments: z.array(z.string().max(80)).max(60).default([]),
  note: z.string().trim().max(1000).optional()
});

export const financierDecisionSchema = z.object({
  financierDecision: z.enum(['SANCTION', 'SANCTION WITH CONDITIONS', 'REJECT', 'REQUEST MORE DOCUMENTS']),
  interestRate: money('Interest rate', { min: 1, max: 40 }).optional(),
  tenureMonths: z.coerce.number().int().min(6).max(360).optional(),
  overrideReason: z.string().trim().max(500).optional()
});

export const noteSchema = z.object({ note: z.string().trim().min(1, 'Note cannot be empty').max(1000) });

export const offerSchema = z.object({
  amount: money('Offer amount', { min: 10000 }),
  interestRate: money('Interest rate', { min: 1, max: 40 }),
  tenureMonths: z.coerce.number().int().min(6).max(360),
  message: z.string().trim().max(500).optional(),
  conditions: z.array(z.string().trim().min(1).max(200)).max(8).default([])
});

export const offerResponseSchema = z.object({ action: z.enum(['accept', 'reject']) });

export const idParamSchema = z.object({ id: z.string().min(3).max(80).regex(/^[A-Za-z0-9_-]+$/) });
