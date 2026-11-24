import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import {
  CreateStockRestockBody,
  CreateStockVisitBody,
  ClearStockRestockInvoiceParams,
  DeleteStockRestockParams,
  DeleteStockVisitParams,
  ListStockRestocksQueryParams,
  ListStockVisitsQueryParams,
  UpdateStockRestockInvoiceBody,
  UpdateStockRestockInvoiceParams,
} from "@workspace/api-zod";
import {
  db,
  stockEntriesTable,
  stockRestocksTable,
  stocktakeLinesTable,
  stockVisitsTable,
  storesTable,
} from "@workspace/db";
// import { reconcileStockLedger } from "../lib/stock-ledger"; // DIMATIKAN (timeout Vercel)
import { iso, normalizeStoreName } from "./helpers";
import { logger } from "../lib/logger";

const router: IRouter = Router();

// Tipe khusus untuk request yang sudah lolos autentikasi
type AuthRequest = Request & { user?: { id: string } };

// ---------------------------------------------------------------------------
// Helper: parse tanggal dengan aman. Return null jika invalid.
// ---------------------------------------------------------------------------
function parseValidDate(input: unknown): Date | null {
  if (input === null || input === undefined || input === "") return null;
  const d = new Date(input as string | number | Date);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---------------------------------------------------------------------------
// Helper: pastikan user sudah login. Return userId atau null.
// ---------------------------------------------------------------------------
function requireUser(req: Request): string | null {
  return (req as AuthRequest).user?.id ?? null;
}

// --- FUNGSI BANTUAN KEAMANAN (Multi-Tenant) ---
async function getSecureStore(storeName: string | undefined, userId: string) {
  if (!storeName) return undefined;
  const [store] = await db
    .select()
    .from(storesTable)
    .where(
      and(
        eq(storesTable.normalizedName, normalizeStoreName(storeName)),
        eq(storesTable.userId, userId),
      ),
    )
    .limit(1);
  return store;
}

async function loadVisit(visitId: number) {
  const [visit] = await db
    .select({
      id: stockVisitsTable.id,
      clientId: stockVisitsTable.clientId,
      store: storesTable.name,
      visitedAt: stockVisitsTable.visitedAt,
      createdAt: stockVisitsTable.createdAt,
    })
    .from(stockVisitsTable)
    .innerJoin(storesTable, eq(stockVisitsTable.storeId, storesTable.id))
    .where(eq(stockVisitsTable.id, visitId))
    .limit(1);

  if (!visit) return undefined;

  const lines = await db
    .select()
    .from(stocktakeLinesTable)
    .where(eq(stocktakeLinesTable.visitId, visitId))
    .orderBy(stocktakeLinesTable.id);

  return {
    ...visit,
    visitedAt: iso(visit.visitedAt),
    createdAt: iso(visit.createdAt),
    lines,
  };
}

// ===========================================================================
// FITUR TAMBAH TOKO BARU (MULTI-TENANT)
// ===========================================================================
router.post("/stores", async (req, res) => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name) {
    res.status(400).json({ error: "Nama toko wajib diisi." });
    return;
  }

  try {
    const normalized = normalizeStoreName(name);

    // FIX #1: Cek nama toko HANYA untuk user ini (bukan global)
    const existingStore = await db
      .select({ id: storesTable.id })
      .from(storesTable)
      .where(
        and(
          eq(storesTable.normalizedName, normalized),
          eq(storesTable.userId, userId) // <--- Tambahan Krusial
        )
      )
      .limit(1);

    if (existingStore.length > 0) {
      res.status(400).json({ error: "Anda sudah memiliki toko dengan nama ini." });
      return;
    }

    const [newStore] = await db
      .insert(storesTable)
      .values({
        name,
        normalizedName: normalized,
        userId,
      })
      .returning();

    res.status(201).json(newStore);
  } catch (error) {
    // FIX #2: Gunakan logger, bukan console.error
    logger.error({ err: error, userId }, "Gagal tambah toko");
    res.status(500).json({ error: "Gagal menambah toko. Silakan coba lagi." });
  }
});

// ===========================================================================
// RUTE KUNJUNGAN STOK OPNAME (STOCK VISITS)
// ===========================================================================
router.get("/stock-visits", async (req, res) => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = ListStockVisitsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Parameter riwayat kunjungan tidak valid." });
    return;
  }

  const requestedStore = parsed.data.store?.trim();
  const store = await getSecureStore(requestedStore, userId);

  if (requestedStore && !store) {
    res.json([]);
    return;
  }

  const visits = await db
    .select({
      id: stockVisitsTable.id,
      clientId: stockVisitsTable.clientId,
      store: storesTable.name,
      visitedAt: stockVisitsTable.visitedAt,
      createdAt: stockVisitsTable.createdAt,
    })
    .from(stockVisitsTable)
    .innerJoin(storesTable, eq(stockVisitsTable.storeId, storesTable.id))
    .where(
      store
        ? eq(stockVisitsTable.storeId, store.id)
        : eq(storesTable.userId, userId),
    )
    .orderBy(desc(stockVisitsTable.visitedAt), desc(stockVisitsTable.id))
    .limit(parsed.data.limit ?? 100);

  if (visits.length === 0) {
    res.json([]);
    return;
  }

  const lineRows = await db
    .select()
    .from(stocktakeLinesTable)
    .where(inArray(stocktakeLinesTable.visitId, visits.map((v) => v.id)))
    .orderBy(stocktakeLinesTable.id);

  const linesByVisit = new Map<number, typeof lineRows>();
  for (const line of lineRows) {
    const lines = linesByVisit.get(line.visitId) ?? [];
    lines.push(line);
    linesByVisit.set(line.visitId, lines);
  }

  res.json(
    visits.map((visit) => ({
      ...visit,
      visitedAt: iso(visit.visitedAt),
      createdAt: iso(visit.createdAt),
      lines: linesByVisit.get(visit.id) ?? [],
    })),
  );
});

router.post("/stock-visits", async (req, res) => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = CreateStockVisitBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data kunjungan stock opname tidak valid." });
    return;
  }

  if (!Array.isArray(parsed.data.lines) || parsed.data.lines.length === 0) {
    res.status(400).json({ error: "Minimal satu produk harus dicatat dalam kunjungan." });
    return;
  }

  const visitedAt = parseValidDate(parsed.data.visitedAt);
  if (!visitedAt) {
    res.status(400).json({ error: "Tanggal kunjungan tidak valid." });
    return;
  }

  const barcodes = parsed.data.lines.map((line) => line.barcode.trim());
  if (new Set(barcodes).size !== barcodes.length) {
    res.status(400).json({ error: "Satu barcode hanya boleh dicatat sekali dalam satu kunjungan." });
    return;
  }

  const store = await getSecureStore(parsed.data.store, userId);
  if (!store) {
    res.status(403).json({ error: "Anda tidak memiliki akses ke toko ini." });
    return;
  }

  try {
    const visitId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(stockVisitsTable)
        .values({
          clientId: parsed.data.clientId,
          storeId: store.id,
          visitedAt,
        })
        .onConflictDoNothing({ target: stockVisitsTable.clientId })
        .returning({ id: stockVisitsTable.id });

      if (!created) {
        const [existing] = await tx
          .select({ id: stockVisitsTable.id })
          .from(stockVisitsTable)
          .where(eq(stockVisitsTable.clientId, parsed.data.clientId))
          .limit(1);
        return existing?.id;
      }

      const lines = await tx
        .insert(stocktakeLinesTable)
        .values(
          parsed.data.lines.map((line) => ({
            visitId: created.id,
            product: line.product.trim(),
            barcode: line.barcode.trim(),
            displayQuantity: line.displayQuantity,
            secondaryDisplayQuantity: line.secondaryDisplayQuantity,
            warehouseQuantity: line.warehouseQuantity,
            totalQuantity:
              line.displayQuantity + line.secondaryDisplayQuantity + line.warehouseQuantity,
          })),
        )
        .returning();

      await tx
        .insert(stockEntriesTable)
        .values(
          lines.map((line) => ({
            clientId: randomUUID(),
            userId,
            store: store.name,
            transaction: "Koreksi SO",
            product: line.product,
            quantity: 0,
            barcode: line.barcode,
            sourceType: "visit_correction",
            sourceId: String(line.id),
            occurredAt: visitedAt,
            countedQuantity: line.totalQuantity,
            countedDisplayQuantity: line.displayQuantity,
            countedSecondaryDisplayQuantity: line.secondaryDisplayQuantity,
            countedWarehouseQuantity: line.warehouseQuantity,
            syncStatus: "local",
          })),
        )
        .onConflictDoNothing({
          target: [stockEntriesTable.sourceType, stockEntriesTable.sourceId],
        });

      return created.id;
    });

    if (!visitId) {
      res.status(500).json({ error: "Kunjungan tidak berhasil disimpan." });
      return;
    }
    const visit = await loadVisit(visitId);
    if (!visit) {
      res.status(500).json({ error: "Kunjungan tersimpan tetapi gagal dimuat ulang." });
      return;
    }
    res.status(201).json(visit);
  } catch (err) {
    logger.error({ err, userId }, "POST /stock-visits failed");
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

router.delete("/stock-visits/:id", async (req, res): Promise<void> => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = DeleteStockVisitParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "ID kunjungan tidak valid." });
    return;
  }

  try {
    const deleted = await db.transaction(async (tx) => {
      const [visit] = await tx
        .select({
          id: stockVisitsTable.id,
          store: storesTable.name,
        })
        .from(stockVisitsTable)
        .innerJoin(storesTable, eq(stockVisitsTable.storeId, storesTable.id))
        .where(
          and(
            eq(stockVisitsTable.id, parsed.data.id),
            eq(storesTable.userId, userId),
          ),
        )
        .limit(1);

      if (!visit) return undefined;

      const lines = await tx
        .select({ id: stocktakeLinesTable.id, barcode: stocktakeLinesTable.barcode })
        .from(stocktakeLinesTable)
        .where(eq(stocktakeLinesTable.visitId, visit.id));

      if (lines.length) {
        await tx
          .delete(stockEntriesTable)
          .where(
            and(
              eq(stockEntriesTable.sourceType, "visit_correction"),
              inArray(
                stockEntriesTable.sourceId,
                lines.map((line) => String(line.id)),
              ),
            ),
          );
      }
      await tx.delete(stockVisitsTable).where(eq(stockVisitsTable.id, visit.id));

      return visit.id;
    });

    if (!deleted) {
      res.status(404).json({
        error: "Kunjungan tidak ditemukan atau Anda tidak berhak menghapusnya.",
      });
      return;
    }
    res.sendStatus(204);
  } catch (err) {
    logger.error({ err, userId }, "DELETE /stock-visits failed");
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

// ===========================================================================
// RUTE BARANG MASUK (STOCK RESTOCKS)
// ===========================================================================
router.get("/stock-restocks", async (req, res) => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = ListStockRestocksQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Parameter riwayat barang masuk tidak valid." });
    return;
  }

  const requestedStore = parsed.data.store?.trim();
  const store = await getSecureStore(requestedStore, userId);

  if (requestedStore && !store) {
    res.json([]);
    return;
  }

  const rows = await db
    .select({
      id: stockRestocksTable.id,
      clientId: stockRestocksTable.clientId,
      store: storesTable.name,
      product: stockRestocksTable.product,
      barcode: stockRestocksTable.barcode,
      quantity: stockRestocksTable.quantity,
      receivedAt: stockRestocksTable.receivedAt,
      note: stockRestocksTable.note,
      invoiceNumber: stockRestocksTable.invoiceNumber,
      invoiceQuantity: stockRestocksTable.invoiceQuantity,
      invoiceDate: stockRestocksTable.invoiceDate,
      invoiceRecordedAt: stockRestocksTable.invoiceRecordedAt,
      createdAt: stockRestocksTable.createdAt,
    })
    .from(stockRestocksTable)
    .innerJoin(storesTable, eq(stockRestocksTable.storeId, storesTable.id))
    .where(
      store
        ? eq(stockRestocksTable.storeId, store.id)
        : eq(storesTable.userId, userId),
    )
    .orderBy(desc(stockRestocksTable.receivedAt), desc(stockRestocksTable.id))
    .limit(parsed.data.limit ?? 100);

  res.json(
    rows.map((row) => ({
      ...row,
      receivedAt: iso(row.receivedAt),
      note: row.note ?? undefined,
      invoiceRecordedAt: row.invoiceRecordedAt ? iso(row.invoiceRecordedAt) : null,
      createdAt: iso(row.createdAt),
      effectiveQuantity: row.invoiceQuantity ?? row.quantity,
    })),
  );
});

router.post("/stock-restocks", async (req, res) => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = CreateStockRestockBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data barang masuk tidak valid." });
    return;
  }

  const receivedAt = parseValidDate(parsed.data.receivedAt);
  if (!receivedAt) {
    res.status(400).json({ error: "Tanggal barang masuk tidak valid." });
    return;
  }

  const store = await getSecureStore(parsed.data.store, userId);
  if (!store) {
    res.status(403).json({ error: "Anda tidak memiliki akses ke toko ini." });
    return;
  }

  try {
    const row = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(stockRestocksTable)
        .values({
          clientId: parsed.data.clientId,
          storeId: store.id,
          product: parsed.data.product.trim(),
          barcode: parsed.data.barcode.trim(),
          quantity: parsed.data.quantity,
          receivedAt,
          note: parsed.data.note?.trim() || null,
        })
        .onConflictDoNothing({ target: stockRestocksTable.clientId })
        .returning();

      const [restock] = created
        ? [created]
        : await tx
            .select()
            .from(stockRestocksTable)
            .where(eq(stockRestocksTable.clientId, parsed.data.clientId))
            .limit(1);
      if (!restock) return undefined;

      await tx
        .insert(stockEntriesTable)
        .values({
          clientId: randomUUID(),
          userId,
          store: store.name,
          transaction: "Barang Masuk",
          product: restock.product,
          quantity: restock.quantity,
          barcode: restock.barcode,
          sourceType: "restock",
          sourceId: String(restock.id),
          occurredAt: restock.receivedAt,
          syncStatus: "local",
        })
        .onConflictDoNothing({
          target: [stockEntriesTable.sourceType, stockEntriesTable.sourceId],
        });

      return restock;
    });

    if (!row) {
      res.status(500).json({ error: "Barang masuk tidak berhasil disimpan." });
      return;
    }

    res.status(201).json({
      ...row,
      store: store.name,
      note: row.note ?? undefined,
      receivedAt: iso(row.receivedAt),
      createdAt: iso(row.createdAt),
      invoiceRecordedAt: row.invoiceRecordedAt ? iso(row.invoiceRecordedAt) : null,
      effectiveQuantity: row.invoiceQuantity ?? row.quantity,
    });
  } catch (err) {
    logger.error({ err, userId }, "POST /stock-restocks failed");
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

router.patch("/stock-restocks/:id/invoice", async (req, res): Promise<void> => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const path = UpdateStockRestockInvoiceParams.safeParse(req.params);
  const parsed = UpdateStockRestockInvoiceBody.safeParse(req.body);
  if (!path.success || !parsed.success) {
    res.status(400).json({ error: "Data faktur atau ID barang masuk tidak valid." });
    return;
  }

  const invoiceNumber = parsed.data.invoiceNumber?.trim();
  if (!invoiceNumber) {
    res.status(400).json({ error: "Nomor faktur wajib diisi." });
    return;
  }

  const invoiceDate = parseValidDate(parsed.data.invoiceDate);
  if (!invoiceDate) {
    res.status(400).json({ error: "Tanggal faktur tidak valid." });
    return;
  }
  const invoiceDateStr = invoiceDate.toISOString().slice(0, 10);

  const recordedAt = new Date();

  try {
    const result = await db.transaction(async (tx) => {
      const [existingRestock] = await tx
        .select({ id: stockRestocksTable.id })
        .from(stockRestocksTable)
        .innerJoin(storesTable, eq(stockRestocksTable.storeId, storesTable.id))
        .where(
          and(eq(stockRestocksTable.id, path.data.id), eq(storesTable.userId, userId)),
        )
        .limit(1);

      if (!existingRestock) return undefined;

      const [updated] = await tx
        .update(stockRestocksTable)
        .set({
          invoiceNumber,
          invoiceQuantity: parsed.data.invoiceQuantity,
          invoiceDate: invoiceDateStr,
          invoiceRecordedAt: recordedAt,
        })
        .where(eq(stockRestocksTable.id, path.data.id))
        .returning();
      if (!updated) return undefined;

      const [store] = await tx
        .select({ name: storesTable.name })
        .from(storesTable)
        .where(eq(storesTable.id, updated.storeId))
        .limit(1);
      if (!store) throw new Error("Toko untuk barang masuk tidak ditemukan.");

      await tx
        .insert(stockEntriesTable)
        .values({
          clientId: randomUUID(),
          userId,
          store: store.name,
          transaction: "Koreksi Faktur",
          product: updated.product,
          quantity: parsed.data.invoiceQuantity - updated.quantity,
          barcode: updated.barcode,
          sourceType: "restock_invoice",
          sourceId: String(updated.id),
          occurredAt: recordedAt,
          createdAt: recordedAt,
          syncStatus: "local",
        })
        .onConflictDoUpdate({
          target: [stockEntriesTable.sourceType, stockEntriesTable.sourceId],
          set: {
            userId,
            store: store.name,
            transaction: "Koreksi Faktur",
            product: updated.product,
            quantity: parsed.data.invoiceQuantity - updated.quantity,
            barcode: updated.barcode,
            occurredAt: recordedAt,
            createdAt: recordedAt,
            syncStatus: "local",
            syncError: null,
          },
        });

      return { updated, store };
    });

    if (!result) {
      res.status(404).json({ error: "Catatan barang masuk tidak ditemukan." });
      return;
    }
    const { updated, store } = result;
    res.json({
      ...updated,
      store: store?.name ?? "",
      note: updated.note ?? undefined,
      receivedAt: iso(updated.receivedAt),
      createdAt: iso(updated.createdAt),
      invoiceRecordedAt: updated.invoiceRecordedAt
        ? iso(updated.invoiceRecordedAt)
        : null,
      effectiveQuantity: updated.invoiceQuantity ?? updated.quantity,
    });
  } catch (err) {
    logger.error({ err, userId }, "PATCH /stock-restocks/:id/invoice failed");
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

router.delete("/stock-restocks/:id/invoice", async (req, res): Promise<void> => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = ClearStockRestockInvoiceParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "ID barang masuk tidak valid." });
    return;
  }

  try {
    const updated = await db.transaction(async (tx) => {
      const [restock] = await tx
        .select({
          id: stockRestocksTable.id,
          storeId: stockRestocksTable.storeId,
          barcode: stockRestocksTable.barcode,
        })
        .from(stockRestocksTable)
        .innerJoin(storesTable, eq(stockRestocksTable.storeId, storesTable.id))
        .where(
          and(
            eq(stockRestocksTable.id, parsed.data.id),
            eq(storesTable.userId, userId),
          ),
        )
        .limit(1);

      if (!restock) return undefined;

      await tx
        .update(stockRestocksTable)
        .set({
          invoiceNumber: null,
          invoiceQuantity: null,
          invoiceDate: null,
          invoiceRecordedAt: null,
        })
        .where(eq(stockRestocksTable.id, restock.id));

      await tx
        .delete(stockEntriesTable)
        .where(
          and(
            eq(stockEntriesTable.sourceType, "restock_invoice"),
            eq(stockEntriesTable.sourceId, String(restock.id)),
          ),
        );

      return restock.id;
    });

    if (!updated) {
      res.status(404).json({ error: "Catatan barang masuk tidak ditemukan." });
      return;
    }
    res.sendStatus(204);
  } catch (err) {
    logger.error({ err, userId }, "DELETE /stock-restocks/:id/invoice failed");
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

router.delete("/stock-restocks/:id", async (req, res): Promise<void> => {
  const userId = requireUser(req);
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak. Silakan login." });
    return;
  }

  const parsed = DeleteStockRestockParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "ID barang masuk tidak valid." });
    return;
  }

  try {
    const deleted = await db.transaction(async (tx) => {
      const [restock] = await tx
        .select({
          id: stockRestocksTable.id,
          storeId: stockRestocksTable.storeId,
          barcode: stockRestocksTable.barcode,
        })
        .from(stockRestocksTable)
        .innerJoin(storesTable, eq(stockRestocksTable.storeId, storesTable.id))
        .where(
          and(
            eq(stockRestocksTable.id, parsed.data.id),
            eq(storesTable.userId, userId),
          ),
        )
        .limit(1);

      if (!restock) return undefined;

      await tx
        .delete(stockEntriesTable)
        .where(
          and(
            inArray(stockEntriesTable.sourceType, ["restock", "restock_invoice"]),
            eq(stockEntriesTable.sourceId, String(restock.id)),
          ),
        );
      await tx.delete(stockRestocksTable).where(eq(stockRestocksTable.id, restock.id));

      return restock.id;
    });

    if (!deleted) {
      res.status(404).json({ error: "Catatan barang masuk tidak ditemukan." });
      return;
    }
    res.sendStatus(204);
  } catch (err) {
    logger.error({ err, userId }, "DELETE /stock-restocks/:id failed");
    res.status(500).json({ error: "Terjadi kesalahan pada server." });
  }
});

export default router;