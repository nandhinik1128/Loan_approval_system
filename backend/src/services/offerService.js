import crypto from 'node:crypto';
import { getDb } from '../db/connection.js';
import { getPolicy, suggestRate } from '../data/policy.js';
import { evaluate } from '../ml/decisionEngine.js';
import { maxApprovableAmount } from '../ml/pathToApproval.js';
import { HttpError } from '../middleware/validate.js';
import { engineInputFromApplication } from './underwritingService.js';
import { findApplicationSync, recordAudit, updateApplicationSync } from './store.js';

// Counter-offer negotiation between Financier and Applicant, modelled as an explicit state machine:
//
//   PENDING --accept--> ACCEPTED   (application becomes SANCTIONED on the accepted terms)
//   PENDING --reject--> REJECTED
//   PENDING --counter-> COUNTERED  (a new PENDING offer from the other party is created, version + 1)
//   PENDING --(7 days)-> EXPIRED   |   PENDING --(financier issues a replacement)--> WITHDRAWN
//
// Invariants: only the party that did NOT propose an offer can respond to it; at most one offer is PENDING per
// application (enforced by a partial unique index in the DB); every transition is recorded in the hash-chained audit log
// inside the same transaction; and every offer, whoever proposes it, must stay inside the hard policy limits.

const NEGOTIABLE_STATUSES = new Set(['submitted', 'admin-review', 'admin-approved', 'conditional', 'negotiating']);
const MAX_VERSIONS = 5;
const OFFER_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const newId = () => `offer_${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();

function mapOffer(row) {
  return {
    id: row.id,
    applicationId: row.application_id,
    version: row.version,
    parentOfferId: row.parent_offer_id,
    proposedByRole: row.proposed_by_role,
    amount: row.amount,
    interestRate: row.interest_rate,
    tenureMonths: row.tenure_months,
    emi: row.emi,
    foir: row.foir,
    pd: row.pd,
    message: row.message,
    conditions: JSON.parse(row.conditions || '[]'),
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    respondedAt: row.responded_at
  };
}

function expireStale(db, applicationId) {
  db.prepare("UPDATE offers SET status = 'EXPIRED', responded_at = ? WHERE application_id = ? AND status = 'PENDING' AND expires_at < ?").run(nowIso(), applicationId, nowIso());
}

export function listOffers(applicationId) {
  const db = getDb();
  expireStale(db, applicationId);
  return db.prepare('SELECT * FROM offers WHERE application_id = ? ORDER BY version ASC').all(applicationId).map(mapOffer);
}

// Evaluates candidate terms with the same hybrid engine used for the original decision.
export function assessTerms(application, { amount, interestRate, tenureMonths }) {
  const base = engineInputFromApplication(application, application.checklist, application.fraudScore || 0);
  const input = { ...base, requestedAmount: amount, interestRate, tenureMonths, docCompleteness: application.underwriting?.inputs?.docCompleteness ?? base.docCompleteness };
  const result = evaluate(input);
  const hardFailures = result.rules.filter((rule) => !rule.passed && rule.severity === 'hard');
  return { result, hardFailures, emi: result.metrics.emi, foir: result.metrics.foir, pd: result.ml.pd };
}

export function suggestOffer(application) {
  const base = engineInputFromApplication(application, application.checklist, application.fraudScore || 0);
  const policy = getPolicy(application.loanType);
  const tenureOptions = [application.tenureMonths, policy.maxTenureMonths].filter((value, index, list) => list.indexOf(value) === index);

  for (const tenureMonths of tenureOptions) {
    const amount = maxApprovableAmount({ ...base, interestRate: application.interestRate }, tenureMonths);
    if (amount) {
      const trial = evaluate({ ...base, requestedAmount: amount, tenureMonths });
      const interestRate = Math.max(suggestRate(policy, trial.ml.pd), policy.minRate);
      const full = amount >= application.requestedAmount;
      return {
        amount: Math.min(amount, application.requestedAmount),
        interestRate,
        tenureMonths,
        rationale: full
          ? `The full amount fits policy at a risk-based rate of ${interestRate}% (estimated default risk ${(trial.ml.pd * 100).toFixed(1)}%).`
          : `The largest amount that clears policy over ${tenureMonths} months is ₹${new Intl.NumberFormat('en-IN').format(amount)}, priced at ${interestRate}% for a ${(trial.ml.pd * 100).toFixed(1)}% default risk.`
      };
    }
  }
  return null;
}

function createOfferRow(db, { application, actor, input, parentOffer, version }) {
  const assessment = assessTerms(application, input);
  const policy = getPolicy(application.loanType);

  if (input.interestRate < policy.minRate) {
    throw new HttpError(422, `The interest rate cannot be below the product floor of ${policy.minRate}%.`);
  }
  if (input.amount > application.requestedAmount && actor.role === 'applicant') {
    throw new HttpError(422, 'A counter-offer cannot ask for more than the originally requested amount.');
  }
  if (assessment.hardFailures.length) {
    throw new HttpError(422, `These terms break policy: ${assessment.hardFailures.map((rule) => rule.detail).join(' ')}`, assessment.hardFailures.map((rule) => ({ field: rule.id, message: rule.detail })));
  }

  const id = newId();
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO offers (id, application_id, version, parent_offer_id, proposed_by_role, proposed_by_id, amount, interest_rate,
                         tenure_months, emi, foir, pd, message, conditions, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
  ).run(id, application.id, version, parentOffer?.id ?? null, actor.role, actor.id, input.amount, input.interestRate, input.tenureMonths, assessment.emi, assessment.foir, assessment.pd, input.message ?? null, JSON.stringify(input.conditions || []), new Date(Date.now() + OFFER_TTL_MS).toISOString(), createdAt);

  return { id, assessment };
}

export function submitOffer(applicationId, actor, input) {
  const db = getDb();

  return db.transaction(() => {
    const application = findApplicationSync(applicationId);
    if (!application) throw new HttpError(404, 'Application not found');
    if (actor.role === 'applicant' && application.applicantId !== actor.id) throw new HttpError(403, 'Access denied');
    if (!NEGOTIABLE_STATUSES.has(application.status)) throw new HttpError(409, `Offers cannot be made while the application is "${application.status}".`);

    expireStale(db, applicationId);
    const pending = db.prepare("SELECT * FROM offers WHERE application_id = ? AND status = 'PENDING'").get(applicationId);
    const latest = db.prepare('SELECT MAX(version) AS version FROM offers WHERE application_id = ?').get(applicationId).version || 0;

    if (latest >= MAX_VERSIONS) throw new HttpError(409, `Negotiation is limited to ${MAX_VERSIONS} rounds. Accept or reject the current offer.`);

    let parentOffer = null;
    if (actor.role === 'applicant') {
      if (!pending || pending.proposed_by_role !== 'financier') throw new HttpError(409, 'There is no financier offer to counter.');
      parentOffer = pending;
      db.prepare("UPDATE offers SET status = 'COUNTERED', responded_at = ?, responded_by_id = ? WHERE id = ?").run(nowIso(), actor.id, pending.id);
    } else if (pending) {
      if (pending.proposed_by_role === 'applicant') {
        parentOffer = pending;
        db.prepare("UPDATE offers SET status = 'COUNTERED', responded_at = ?, responded_by_id = ? WHERE id = ?").run(nowIso(), actor.id, pending.id);
      } else {
        db.prepare("UPDATE offers SET status = 'WITHDRAWN', responded_at = ?, responded_by_id = ? WHERE id = ?").run(nowIso(), actor.id, pending.id);
      }
    }

    const { id, assessment } = createOfferRow(db, { application, actor, input, parentOffer, version: latest + 1 });

    updateApplicationSync(applicationId, { status: 'negotiating', financierDecision: 'COUNTER OFFER' });
    recordAudit(
      {
        applicationId,
        actorId: actor.id,
        actorRole: actor.role,
        action: actor.role === 'financier' ? 'offer-proposed' : 'offer-countered',
        message: `${actor.role === 'financier' ? 'Offer' : 'Counter-offer'} v${latest + 1}: ₹${new Intl.NumberFormat('en-IN').format(input.amount)} at ${input.interestRate}% for ${input.tenureMonths} months`,
        payload: { offerId: id, amount: input.amount, interestRate: input.interestRate, tenureMonths: input.tenureMonths, emi: assessment.emi, foir: assessment.foir, pd: assessment.pd, conditions: input.conditions || [] }
      },
      db
    );

    return listOffers(applicationId);
  })();
}

export function respondToOffer(applicationId, offerId, actor, action) {
  const db = getDb();

  return db.transaction(() => {
    const application = findApplicationSync(applicationId);
    if (!application) throw new HttpError(404, 'Application not found');
    if (actor.role === 'applicant' && application.applicantId !== actor.id) throw new HttpError(403, 'Access denied');

    expireStale(db, applicationId);
    const offer = db.prepare('SELECT * FROM offers WHERE id = ? AND application_id = ?').get(offerId, applicationId);
    if (!offer) throw new HttpError(404, 'Offer not found');
    if (offer.status !== 'PENDING') throw new HttpError(409, `This offer is already ${offer.status.toLowerCase()}.`);
    if (offer.proposed_by_role === actor.role) throw new HttpError(403, 'You cannot respond to your own offer; wait for the other party.');

    const respondedAt = nowIso();
    if (action === 'reject') {
      db.prepare("UPDATE offers SET status = 'REJECTED', responded_at = ?, responded_by_id = ? WHERE id = ?").run(respondedAt, actor.id, offerId);
      recordAudit({ applicationId, actorId: actor.id, actorRole: actor.role, action: 'offer-rejected', message: `Offer v${offer.version} rejected`, payload: { offerId } }, db);
      return listOffers(applicationId);
    }

    // Re-check policy at acceptance time: the application may have changed (e.g. fraud hold) since the offer was made.
    const recheck = assessTerms(application, { amount: offer.amount, interestRate: offer.interest_rate, tenureMonths: offer.tenure_months });
    if (recheck.hardFailures.length) throw new HttpError(422, 'These terms no longer satisfy policy and cannot be accepted.');

    db.prepare("UPDATE offers SET status = 'ACCEPTED', responded_at = ?, responded_by_id = ? WHERE id = ?").run(respondedAt, actor.id, offerId);
    updateApplicationSync(applicationId, {
      status: 'sanctioned',
      financierDecision: 'SANCTION',
      interestRate: offer.interest_rate,
      tenureMonths: offer.tenure_months,
      decisionSummary: {
        ...(application.decisionSummary || {}),
        emi: offer.emi,
        monthlyInstallment: offer.emi,
        totalRepayable: Math.round(offer.emi * offer.tenure_months),
        interestRate: offer.interest_rate,
        tenureMonths: offer.tenure_months,
        sanctionedAmount: offer.amount,
        acceptedOfferId: offer.id,
        conditions: JSON.parse(offer.conditions || '[]')
      }
    });
    recordAudit(
      {
        applicationId,
        actorId: actor.id,
        actorRole: actor.role,
        action: 'offer-accepted',
        message: `Offer v${offer.version} accepted - loan sanctioned`,
        payload: { offerId, amount: offer.amount, interestRate: offer.interest_rate, tenureMonths: offer.tenure_months, emi: offer.emi }
      },
      db
    );
    return listOffers(applicationId);
  })();
}
