import { logger } from "../lib/logger.js";

type Task = () => Promise<unknown>;

/**
 * Per-minute and hourly background work, run by every worker instance. The tasks are safe to run on
 * several instances at once: each claims its work in the database or through an exclusive queue.
 */
export class BackgroundScheduler {
  private timer?: NodeJS.Timeout;
  private lastHour = -1;
  private stopped = true;

  constructor(private readonly tasks: { everyMinute: Task[]; everyHour: Task[] }) {}

  start() {
    this.stopped = false;
    void this.loop();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async loop() {
    const hour = Math.floor(Date.now() / 3600_000);
    const due = [...this.tasks.everyMinute];
    if (hour !== this.lastHour) due.push(...this.tasks.everyHour);
    this.lastHour = hour;
    for (const r of await Promise.allSettled(due.map((t) => t()))) {
      if (r.status === "rejected") logger.error({ err: r.reason instanceof Error ? r.reason.message : "unknown" }, "background task failed");
    }
    // Next full minute, so a 09:00 schedule starts at 09:00.
    if (!this.stopped) this.timer = setTimeout(() => void this.loop(), 60_000 - (Date.now() % 60_000) + 250);
  }
}
