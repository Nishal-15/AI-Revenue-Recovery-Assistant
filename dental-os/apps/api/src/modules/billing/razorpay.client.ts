import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env';

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Thin Razorpay REST client (orders, refunds, signature verification). */
@Injectable()
export class RazorpayClient {
  private auth() {
    const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret } = env();
    if (!id || !secret) throw new ServiceUnavailableException('Online payments are not configured');
    return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
  }

  get keyId() {
    return env().RAZORPAY_KEY_ID;
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: 'POST',
      headers: { authorization: this.auth(), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as T & { error?: { description?: string } };
    if (!res.ok) throw new ServiceUnavailableException(json.error?.description ?? 'Payment provider error');
    return json;
  }

  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>) {
    return this.call<{ id: string; amount: number; currency: string }>('/orders', {
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes,
    });
  }

  refund(paymentId: string, amountPaise: number, notes: Record<string, string>) {
    return this.call<{ id: string; status: string }>(`/payments/${paymentId}/refund`, { amount: amountPaise, notes, speed: 'normal' });
  }

  /** Checkout handler signature: HMAC_SHA256(order_id|payment_id, key_secret). */
  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    const secret = env().RAZORPAY_KEY_SECRET;
    if (!secret) return false;
    return safeEqual(createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex'), signature);
  }

  /** Webhook signature: HMAC_SHA256(raw body, webhook_secret). */
  verifyWebhook(rawBody: Buffer, signature: string): boolean {
    const secret = env().RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return false;
    return safeEqual(createHmac('sha256', secret).update(rawBody).digest('hex'), signature);
  }
}
