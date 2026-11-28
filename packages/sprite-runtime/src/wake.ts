// Puerta de conciencia de sueño: después de detectar un despertar, ninguna
// acción puede continuar hasta que el llamador responda "¿qué cambió mientras
// dormía?". Fuentes: https://docs.fly.io/sprites/concepts/lifecycle.md y
// https://community.fly.io/t/freezing-running-agents-on-sprites-with-criu-7-things-the-docs-dont-mention/29179

import { SleepDetector, type SleepEvidence } from './clock.ts';
import { RuntimeError } from './errors.ts';

export const WAKE_QUESTION = '¿Qué cambió mientras dormía?';

export type GateReason = 'continuous' | 'pending' | 'woke';

export interface GateDecision {
  readonly allowed: boolean;
  readonly reason: GateReason;
  readonly question: string | null;
  readonly evidence: SleepEvidence | null;
}

export interface Reconciliation {
  readonly question: string;
  readonly findings: readonly string[];
  readonly checkedAtMs: number;
}

type GateState = 'baseline' | 'awake' | 'pending' | 'reconciled';

export class SleepGateError extends RuntimeError {
  readonly question: string;
  readonly evidence: SleepEvidence | null;

  constructor(question: string, evidence: SleepEvidence | null) {
    super('sleep_gate', `accion bloqueada: responder "${question}" antes de continuar`, {
      details: { question, reason: evidence?.reason ?? 'pending' },
    });
    this.question = question;
    this.evidence = evidence;
  }
}

export interface WakeGateOptions {
  readonly detector?: SleepDetector;
  readonly question?: string;
}

export class WakeGate {
  readonly detector: SleepDetector;
  readonly question: string;
  private state: GateState = 'baseline';
  private lastEvidence: SleepEvidence | null = null;

  constructor(options: WakeGateOptions = {}) {
    this.detector = options.detector ?? new SleepDetector();
    this.question = options.question ?? WAKE_QUESTION;
  }

  get pendingQuestion(): string | null {
    return this.state === 'pending' ? this.question : null;
  }

  get evidence(): SleepEvidence | null {
    return this.lastEvidence;
  }

  check(): GateDecision {
    const evidence = this.detector.sample();
    if (evidence !== null) {
      this.lastEvidence = evidence;
      this.state = 'pending';
      return { allowed: false, reason: 'woke', question: this.question, evidence };
    }
    if (this.state === 'pending') {
      return { allowed: false, reason: 'pending', question: this.question, evidence: this.lastEvidence };
    }
    if (this.state === 'baseline') this.state = 'awake';
    return { allowed: true, reason: 'continuous', question: null, evidence: null };
  }

  requireClear(): void {
    const decision = this.check();
    if (!decision.allowed) throw new SleepGateError(decision.question ?? this.question, decision.evidence);
  }

  // La respuesta debe tener contenido: una lista vacía no es una reconciliación.
  reconcile(findings: readonly string[], checkedAtMs: number = Date.now()): Reconciliation {
    if (this.state !== 'pending') {
      throw new RuntimeError('invalid_argument', 'no hay despertar pendiente de reconciliar');
    }
    if (!Array.isArray(findings) || findings.length === 0) {
      throw new RuntimeError('invalid_argument', 'la reconciliación necesita al menos un hallazgo');
    }
    const clean = findings.map((finding) => finding.trim());
    if (clean.some((finding) => finding.length === 0)) {
      throw new RuntimeError('invalid_argument', 'los hallazgos no pueden estar vacíos');
    }
    if (!Number.isFinite(checkedAtMs)) {
      throw new RuntimeError('invalid_argument', 'checkedAtMs debe ser finito');
    }
    this.state = 'reconciled';
    return { question: this.question, findings: clean, checkedAtMs };
  }

  reset(): void {
    this.detector.reset();
    this.state = 'baseline';
    this.lastEvidence = null;
  }
}
