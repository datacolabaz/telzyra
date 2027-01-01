import { afterEach, describe, expect, it } from "vitest";
import { PgBossQueue, QUEUES } from "../../src/queue/queue.js";

/** The real pg-boss queue (every other test uses the in-memory one). */
describe("PgBossQueue", () => {
  const queues: PgBossQueue[] = [];
  afterEach(async () => {
    await Promise.all(queues.splice(0).map((q) => q.stop()));
  });
  const start = async (seen: string[], worker = true) => {
    const q = new PgBossQueue(process.env.DATABASE_URL!);
    queues.push(q);
    const handler = (name: string) => async (data: unknown) => void seen.push(`${name}:${Object.values(data as object)[0]}`);
    await q.start(Object.fromEntries(Object.values(QUEUES).map((n) => [n, handler(n)])) as never, worker);
    return q;
  };

  it("wakes a worker on another instance at once, without waiting for the slow safety poll", async () => {
    const seen: string[] = [];
    await start(seen);
    const api = await start([], false);
    await new Promise((r) => setTimeout(r, 3000)); // let the first poll pass
    const at = Date.now();
    await api.send(QUEUES.execute, { executionId: "e1" });
    while (!seen.length && Date.now() - at < 15_000) await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual([`${QUEUES.execute}:e1`]);
    expect(Date.now() - at).toBeLessThan(5000);
  }, 40_000);

  it("does not queue the same execution twice", async () => {
    const seen: string[] = [];
    const api = await start([], false);
    await api.send(QUEUES.execute, { executionId: "e2" }, { singletonKey: "e2" });
    await api.send(QUEUES.execute, { executionId: "e2" }, { singletonKey: "e2" });
    await start(seen);
    await new Promise((r) => setTimeout(r, 6000));
    expect(seen).toEqual([`${QUEUES.execute}:e2`]);
  }, 40_000);
});
