import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The same key never produces two e-mails (the provider deduplicates for 24 hours). */
  idempotencyKey?: string;
}

/**
 * Transactional e-mail through Resend's HTTP API. Without RESEND_API_KEY e-mail is off:
 * `enabled` is false and callers tell the user, rather than pretending that a message was sent.
 */
export class Mailer {
  constructor(
    private readonly opts: { apiKey?: string; from?: string; fetchImpl?: typeof fetch; retryDelayMs?: number } = { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM },
  ) {}

  get enabled() {
    return !!this.opts.apiKey && !!this.opts.from;
  }

  /** Returns true once the provider accepted the message. Retries temporary failures. */
  async send(mail: Email): Promise<boolean> {
    if (!this.enabled) return false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      let status = 0;
      try {
        const res = await (this.opts.fetchImpl ?? fetch)("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.opts.apiKey}`,
            "Content-Type": "application/json",
            ...(mail.idempotencyKey ? { "Idempotency-Key": mail.idempotencyKey } : {}),
          },
          body: JSON.stringify({ from: this.opts.from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return true;
        status = res.status;
      } catch {
        /* network failure: retried below */
      }
      const retryable = status === 0 || status === 429 || status >= 500;
      // Never log the recipient or the body: it can contain a single-use link.
      logger.warn({ status, attempt }, "email send failed");
      if (!retryable) return false;
      if (attempt < 3) await new Promise((r) => setTimeout(r, (this.opts.retryDelayMs ?? 1000) * attempt));
    }
    return false;
  }
}
