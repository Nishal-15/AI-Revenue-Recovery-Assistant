import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from '../../redis/redis.module';

export interface PendingAction {
  action: string;
  args: unknown;
  /** conversation turn in which it was prepared */
  turn: number;
}

const KEY = (conversationId: string) => `ai:confirm:${conversationId}`;
const TTL_SECONDS = 30 * 60;

/**
 * "Ask before you act", enforced in code rather than left to the model.
 *
 * Tools that change something (book, cancel, reschedule, accept a time) never act directly: the call
 * only *prepares* the action and returns a summary for the AI to read back. The action runs when the
 * AI calls confirm_action — and that is accepted only in a LATER turn, i.e. after the person has sent
 * another message (their "yes"). A model that skips the question, or calls the tool twice in one
 * turn, therefore cannot book anything by itself. One pending action per conversation; preparing a
 * new one replaces it; it expires after 30 minutes.
 */
@Injectable()
export class ConfirmationGate {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async propose(conversationId: string, turn: number, action: string, args: unknown, summary: string) {
    const pending: PendingAction = { action, args, turn };
    await this.redis.set(KEY(conversationId), JSON.stringify(pending), 'EX', TTL_SECONDS);
    return {
      status: 'NEEDS_CONFIRMATION',
      summary,
      next_step:
        'Nothing has been done yet. Read this summary to the person in plain words and ask them to confirm. ' +
        'Only after they say yes in their next message, call confirm_action. If they want changes, prepare it again with the new details.',
    };
  }

  /** The prepared action, if it may run now. Throws a message the AI can act on otherwise. */
  async take(conversationId: string, turn: number): Promise<PendingAction> {
    const raw = await this.redis.get(KEY(conversationId));
    if (!raw) throw new Error('There is nothing waiting for confirmation (it may have expired after 30 minutes). Do not call confirm_action again in this reply: prepare the action again first.');
    const pending = JSON.parse(raw) as PendingAction;
    if (pending.turn >= turn) {
      throw new Error('Not confirmed yet. Do not call confirm_action again in this reply: read the summary to the person, ask them to confirm and wait for their answer.');
    }
    await this.redis.del(KEY(conversationId));
    return pending;
  }
}
