import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../../config/env';

/**
 * Shared Anthropic client. Model defaults to Claude Opus 5.5 (AI_MODEL env).
 * Every request opts into server-side refusal fallbacks
 * (`fallbacks: 'default'` + beta `server-side-fallback-2026-07-01`) so a
 * safety-classifier decline is retried on a fallback model instead of failing
 * the patient's conversation.
 */
@Injectable()
export class ClaudeClient {
  private instance?: Anthropic;

  static readonly FALLBACK_BETA = 'server-side-fallback-2026-07-01' as const;

  get model(): string {
    return env().AI_MODEL;
  }

  get enabled(): boolean {
    return !!env().ANTHROPIC_API_KEY;
  }

  get client(): Anthropic {
    if (!this.enabled) throw new ServiceUnavailableException('AI features are not configured');
    this.instance ??= new Anthropic({ apiKey: env().ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
    return this.instance;
  }
}
