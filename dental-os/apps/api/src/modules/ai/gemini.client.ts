import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ApiError, FinishReason, GoogleGenAI, type Content, type FunctionDeclaration, type LiveConnectParameters, type Part, type Session } from '@google/genai';
import { z } from 'zod';
import { env } from '../../config/env';

/** A tool the model may call: JSON Schema parameters, run by our own code. */
export interface ToolSpec {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
}

export interface ToolChatResult {
  reply: string;
  /** The full transcript to store (append-only; model turns are kept exactly as returned). */
  history: Content[];
  /** The provider blocked the request or the answer on safety grounds. */
  blocked: boolean;
}

const TIMEOUT_MS = 30_000;

/**
 * Shared Google Gemini client: the website concierge, the patient-portal booking assistant and the
 * marketing studio. Budget-first defaults:
 *  - a "flash-lite" model (GEMINI_MODEL), low temperature, small output caps;
 *  - only the most recent turns are sent (RECENT_TURNS), so a long chat doesn't grow its cost;
 *  - the system instruction and tool list are identical on every call, so Gemini's implicit
 *    caching can reuse the prefix.
 * Patient data goes to Google only on a paid (no training) Gemini API project; production refuses
 * to start with AI switched on until AI_DATA_PROCESSING_AGREEMENT=true confirms that.
 */
@Injectable()
export class GeminiClient {
  private readonly logger = new Logger(GeminiClient.name);
  private instance?: GoogleGenAI;
  private liveInstance?: GoogleGenAI;

  /** Turns (patient/guest messages) sent with each request; older ones stay stored but aren't re-sent. */
  static readonly RECENT_TURNS = 8;

  get enabled(): boolean {
    return !!env().GEMINI_API_KEY;
  }

  get model(): string {
    return env().GEMINI_MODEL;
  }

  private get ai(): GoogleGenAI {
    if (!this.enabled) throw new ServiceUnavailableException('AI features are not configured');
    // Short, bounded retries for rate limits (429) and brief outages (503): a patient shouldn't wait long.
    this.instance ??= new GoogleGenAI({ apiKey: env().GEMINI_API_KEY, httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 3, initialDelay: 1, maxDelay: 4 } } });
    return this.instance;
  }

  /**
   * Opens a Gemini Live (real-time audio) session for the voice agent. Live preview models are
   * served on a different API version (GEMINI_LIVE_API_VERSION), so this uses its own instance.
   */
  liveConnect(params: Omit<LiveConnectParameters, 'model'>): Promise<Session> {
    if (!this.enabled) throw new ServiceUnavailableException('AI features are not configured');
    const e = env();
    this.liveInstance ??= new GoogleGenAI({ apiKey: e.GEMINI_API_KEY, httpOptions: { apiVersion: e.GEMINI_LIVE_API_VERSION } });
    return this.liveInstance.live.connect({ ...params, model: e.GEMINI_LIVE_MODEL });
  }

  /**
   * Tool-calling chat: send the conversation, run the functions the model asks for (all calls of a
   * turn together), and repeat until it answers in text or maxRounds is reached.
   */
  async toolChat(input: {
    system: string;
    tools: ToolSpec[];
    history: Content[];
    message: string;
    runTool: (name: string, args: unknown) => Promise<unknown>;
    maxRounds?: number;
    maxOutputTokens?: number;
  }): Promise<ToolChatResult> {
    const history = [...input.history, { role: 'user', parts: [{ text: input.message }] } satisfies Content];
    const functionDeclarations = input.tools.map(toDeclaration);
    for (let round = 0; round < (input.maxRounds ?? 6); round++) {
      const res = await this.call(() =>
        this.ai.models.generateContent({
          model: this.model,
          contents: recentTurns(history, GeminiClient.RECENT_TURNS),
          config: {
            systemInstruction: input.system,
            tools: [{ functionDeclarations }],
            temperature: 0.3,
            maxOutputTokens: input.maxOutputTokens ?? 800,
          },
        }),
      );
      const candidate = res.candidates?.[0];
      if (res.promptFeedback?.blockReason || isSafetyStop(candidate?.finishReason)) return { reply: '', history, blocked: true };
      // Keep the model's turn exactly as returned (it can carry thought signatures that must come back unchanged).
      if (candidate?.content) history.push({ role: 'model', parts: candidate.content.parts ?? [] });

      const calls = res.functionCalls ?? [];
      if (calls.length === 0) return { reply: plainText(res.text ?? ''), history, blocked: false };

      const responses: Part[] = await Promise.all(
        calls.map(async (c) => {
          try {
            const result = await input.runTool(c.name ?? '', c.args ?? {});
            return { functionResponse: { id: c.id, name: c.name, response: { result } } };
          } catch (err) {
            const message = err instanceof HttpException ? JSON.stringify(err.getResponse()) : err instanceof Error ? err.message : 'Tool failed';
            return { functionResponse: { id: c.id, name: c.name, response: { error: message.slice(0, 500) } } };
          }
        }),
      );
      history.push({ role: 'user', parts: responses });
    }
    return { reply: '', history, blocked: false };
  }

  /** One structured answer validated against a Zod schema (marketing drafts). */
  async generateJson<T>(input: { system: string; prompt: string; schema: z.ZodType<T>; maxOutputTokens?: number }): Promise<T | null> {
    const res = await this.call(() =>
      this.ai.models.generateContent({
        model: this.model,
        contents: input.prompt,
        config: {
          systemInstruction: input.system,
          responseMimeType: 'application/json',
          responseJsonSchema: z.toJSONSchema(input.schema, { target: 'draft-7', unrepresentable: 'any' }),
          temperature: 0.7,
          maxOutputTokens: input.maxOutputTokens ?? 8192,
        },
      }),
    );
    if (res.promptFeedback?.blockReason || isSafetyStop(res.candidates?.[0]?.finishReason)) return null;
    try {
      const parsed = input.schema.safeParse(JSON.parse(res.text ?? ''));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /** Provider errors never leak details to callers (or keys to logs). */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ApiError) {
        this.logger.warn(`Gemini request failed (${err.status})`);
        if (err.status === 429) throw new HttpException({ code: 'AI_BUSY', message: 'The assistant is busy right now. Please try again in a minute.' }, 503);
      } else {
        this.logger.warn(`Gemini request failed: ${err instanceof Error ? err.name : 'unknown error'}`);
      }
      throw new HttpException({ code: 'AI_UNAVAILABLE', message: 'The assistant is unavailable right now. Please try again shortly.' }, 503);
    }
  }
}

/** Chat bubbles show plain text: drop markdown emphasis and headings the model may add anyway. */
export function plainText(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[*•]\s+/gm, '– ')
    .trim();
}

function toDeclaration(t: ToolSpec): FunctionDeclaration {
  const hasParams = Object.keys(t.input_schema.properties).length > 0;
  return { name: t.name, description: t.description, ...(hasParams ? { parametersJsonSchema: t.input_schema } : {}) };
}

function isSafetyStop(reason: FinishReason | undefined) {
  return reason === FinishReason.SAFETY || reason === FinishReason.PROHIBITED_CONTENT || reason === FinishReason.BLOCKLIST || reason === FinishReason.SPII;
}

/** True for a user turn the person typed (not a batch of function results). */
const isTypedTurn = (c: Content) => c.role === 'user' && (c.parts ?? []).some((p) => typeof p.text === 'string');

/**
 * The last `turns` typed messages and everything after the first of them. Cutting only at a typed
 * user message keeps every function call next to its response.
 */
export function recentTurns(history: Content[], turns: number): Content[] {
  let seen = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (isTypedTurn(history[i]!) && ++seen === turns) return history.slice(i);
  }
  return history;
}

/** Transcripts written by the earlier Claude version use role "assistant": those chats can't be continued. */
export function isGeminiTranscript(messages: unknown): messages is Content[] {
  return Array.isArray(messages) && messages.every((m) => typeof m === 'object' && m !== null && (m as { role?: string }).role !== 'assistant');
}
