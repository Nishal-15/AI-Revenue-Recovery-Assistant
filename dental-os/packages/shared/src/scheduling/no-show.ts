/**
 * No-show risk model — logistic regression over features that are known at
 * booking time. Ships with conservative prior coefficients (derived from
 * published outpatient no-show literature); `apps/api/scripts/train-no-show.ts`
 * refits them on the clinic's own appointment history and stores them in
 * ClinicSetting `ai.noShowModel`, after which the API uses the fitted model.
 *
 * The model is deliberately explainable: every prediction returns the
 * features that pushed the risk up, so front-desk staff know *why* to call.
 */

export interface NoShowFeatures {
  priorAppointments: number;
  priorNoShows: number;
  priorLateCancellations: number;
  leadTimeDays: number;
  isNewPatient: boolean;
  /** Clinic-local hour of the appointment start (0–23). */
  hour: number;
  /** 0 = Sunday … 6 = Saturday */
  dayOfWeek: number;
  confirmedReminder: boolean;
  depositPaid: boolean;
  bookedOnline: boolean;
}

export interface NoShowModel {
  version: string;
  intercept: number;
  weights: Record<FeatureName, number>;
}

export type FeatureName =
  | 'noShowRate'
  | 'lateCancelRate'
  | 'leadTimeLog'
  | 'newPatient'
  | 'earlyOrLate'
  | 'monday'
  | 'confirmedReminder'
  | 'depositPaid'
  | 'bookedOnline';

export const DEFAULT_NO_SHOW_MODEL: NoShowModel = {
  version: 'prior-2026.1',
  intercept: -2.4,
  weights: {
    noShowRate: 3.1,
    lateCancelRate: 1.2,
    leadTimeLog: 0.38,
    newPatient: 0.45,
    earlyOrLate: 0.25,
    monday: 0.15,
    confirmedReminder: -1.1,
    depositPaid: -0.9,
    bookedOnline: 0.2,
  },
};

const LABELS: Record<FeatureName, string> = {
  noShowRate: 'History of missed appointments',
  lateCancelRate: 'History of late cancellations',
  leadTimeLog: 'Booked far in advance',
  newPatient: 'First visit to the clinic',
  earlyOrLate: 'Very early or late slot',
  monday: 'Monday appointment',
  confirmedReminder: 'Confirmed via reminder',
  depositPaid: 'Deposit paid',
  bookedOnline: 'Booked online without a call',
};

export function featureVector(f: NoShowFeatures): Record<FeatureName, number> {
  // Laplace smoothing so one missed visit out of one doesn't read as 100 %.
  const denom = f.priorAppointments + 2;
  return {
    noShowRate: f.priorNoShows / denom,
    lateCancelRate: f.priorLateCancellations / denom,
    leadTimeLog: Math.log1p(Math.max(0, f.leadTimeDays)),
    newPatient: f.isNewPatient ? 1 : 0,
    earlyOrLate: f.hour < 10 || f.hour >= 18 ? 1 : 0,
    monday: f.dayOfWeek === 1 ? 1 : 0,
    confirmedReminder: f.confirmedReminder ? 1 : 0,
    depositPaid: f.depositPaid ? 1 : 0,
    bookedOnline: f.bookedOnline ? 1 : 0,
  };
}

export interface NoShowPrediction {
  probability: number;
  band: 'LOW' | 'MEDIUM' | 'HIGH';
  drivers: string[];
  modelVersion: string;
}

export function predictNoShow(
  features: NoShowFeatures,
  model: NoShowModel = DEFAULT_NO_SHOW_MODEL,
): NoShowPrediction {
  const x = featureVector(features);
  let z = model.intercept;
  const contributions: [FeatureName, number][] = [];
  for (const k of Object.keys(model.weights) as FeatureName[]) {
    const c = model.weights[k] * x[k];
    z += c;
    contributions.push([k, c]);
  }
  const probability = 1 / (1 + Math.exp(-z));
  const drivers = contributions
    .filter(([, c]) => c > 0.1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k]) => LABELS[k]);
  return {
    probability: Math.round(probability * 1000) / 1000,
    band: probability >= 0.3 ? 'HIGH' : probability >= 0.15 ? 'MEDIUM' : 'LOW',
    drivers,
    modelVersion: model.version,
  };
}

/**
 * Fit weights with L2-regularised batch gradient descent. Small and dependency
 * free — a clinic has thousands, not millions, of appointments.
 */
export function trainNoShowModel(
  samples: { features: NoShowFeatures; noShow: boolean }[],
  opts: { epochs?: number; learningRate?: number; l2?: number; version?: string } = {},
): NoShowModel {
  const epochs = opts.epochs ?? 600;
  const lr = opts.learningRate ?? 0.3;
  const l2 = opts.l2 ?? 0.01;
  const keys = Object.keys(DEFAULT_NO_SHOW_MODEL.weights) as FeatureName[];
  const X = samples.map((s) => featureVector(s.features));
  const y = samples.map((s) => (s.noShow ? 1 : 0));
  const w: Record<FeatureName, number> = { ...DEFAULT_NO_SHOW_MODEL.weights };
  let b = DEFAULT_NO_SHOW_MODEL.intercept;
  const n = Math.max(1, samples.length);

  for (let epoch = 0; epoch < epochs; epoch++) {
    const grad: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    let gradB = 0;
    for (let i = 0; i < X.length; i++) {
      let z = b;
      for (const k of keys) z += w[k] * X[i][k];
      const err = 1 / (1 + Math.exp(-z)) - y[i];
      gradB += err;
      for (const k of keys) grad[k] += err * X[i][k];
    }
    b -= (lr * gradB) / n;
    for (const k of keys) w[k] -= lr * (grad[k] / n + l2 * w[k]);
  }
  return { version: opts.version ?? `fitted-${new Date().toISOString().slice(0, 10)}`, intercept: b, weights: w };
}

/** ROC AUC of a model on labelled samples (1 = perfect ranking, 0.5 = chance). */
export function evaluateNoShowModel(samples: { features: NoShowFeatures; noShow: boolean }[], model: NoShowModel): number {
  const scored = samples.map((s) => ({ p: predictNoShow(s.features, model).probability, y: s.noShow }));
  const pos = scored.filter((s) => s.y);
  const neg = scored.filter((s) => !s.y);
  if (!pos.length || !neg.length) return Number.NaN;
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/**
 * Time-ordered holdout: fit on the oldest 80 %, compare against `current` on the
 * newest 20 %. Returns a model refit on everything only if it wins.
 */
export function retrainIfBetter(
  samples: { features: NoShowFeatures; noShow: boolean }[],
  current: NoShowModel,
): { model: NoShowModel | null; currentAuc: number; candidateAuc: number } {
  const cut = Math.floor(samples.length * 0.8);
  const holdout = samples.slice(cut);
  const candidate = trainNoShowModel(samples.slice(0, cut));
  const currentAuc = evaluateNoShowModel(holdout, current);
  const candidateAuc = evaluateNoShowModel(holdout, candidate);
  const better = Number.isFinite(candidateAuc) && (!Number.isFinite(currentAuc) || candidateAuc > currentAuc);
  return { model: better ? trainNoShowModel(samples) : null, currentAuc, candidateAuc };
}
