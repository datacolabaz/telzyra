import type { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/session.service.js";
import type { Db } from "../db/client.js";
import { Errors } from "../lib/errors.js";
import { forWorkspace } from "../tenancy/scoped-db.js";

const PAGE = 50;

/** The workspace's Data Store records, for the "Data" page. Workflows write them (core-steps.ts). */
export class DataService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: AuthContext, q: { collection?: string; search?: string; page: number }) {
    const db = forWorkspace(this.db, ctx.workspaceId);
    const page = Number.isInteger(q.page) && q.page > 0 ? Math.min(q.page, 1000) : 1;
    const where = { ...(q.collection ? { collection: q.collection } : {}), ...(q.search ? { key: { contains: q.search, mode: "insensitive" as const } } : {}) };
    const [collections, total, items] = await Promise.all([
      this.db.dataRecord.groupBy({ by: ["collection"], where: { workspaceId: ctx.workspaceId }, _count: true, orderBy: { collection: "asc" } }),
      db.dataRecord.count({ where }),
      db.dataRecord.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page - 1) * PAGE, take: PAGE, select: { id: true, collection: true, key: true, value: true, updatedAt: true } }),
    ]);
    return { collections: collections.map((c) => ({ name: c.collection, count: c._count })), items, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) };
  }

  async remove(ctx: AuthContext, id: string) {
    const { count } = await forWorkspace(this.db, ctx.workspaceId).dataRecord.deleteMany({ where: { id } });
    if (!count) throw Errors.notFound();
    await this.audit.record({ action: "data.deleted", workspaceId: ctx.workspaceId, actorUserId: ctx.userId, targetType: "data_record", targetId: id });
  }

  /** All records (the store holds at most 10 000) with a BOM, so that Excel reads the letters correctly. */
  async csv(ctx: AuthContext, collection?: string) {
    const rows = await forWorkspace(this.db, ctx.workspaceId).dataRecord.findMany({ where: collection ? { collection } : {}, orderBy: [{ collection: "asc" }, { updatedAt: "asc" }] });
    const lines = rows.map((r) => [r.collection, r.key, typeof r.value === "string" ? r.value : JSON.stringify(r.value), r.updatedAt.toISOString()]);
    return `\uFEFF${[["collection", "key", "value", "updated_at"], ...lines].map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;
  }
}

/** Values come from outside (forms, messages): text that a spreadsheet would run as a formula is neutralised. */
export function csvCell(v: string) {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+([.,]\d+)?$/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}
