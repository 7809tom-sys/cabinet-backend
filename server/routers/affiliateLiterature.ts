import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { adminProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { storagePut } from "../storage";
import { affiliateLiterature } from "../../drizzle/schema";
import {
  LIBRARY_CATEGORIES,
  LIBRARY_DOCUMENT_FILE_PREFIX,
  visibilityForAffiliateLibrarySwitch,
  type LibraryVisibility,
} from "@shared/libraryVisibility";
import { TRPCError } from "@trpc/server";
import {
  LIBRARY_VISIBILITY_MIGRATION,
  LibrarySchemaError,
  missingLiteratureColumns,
  readLiteratureRows,
  writeLiteratureRow,
} from "../lib/affiliateLiteratureSchema";
import { describedDatabaseError } from "../lib/orderSchemaGuard";

const MAX_FILE_BYTES = 24 * 1024 * 1024;
/** Closed set of categories a write may store, including "Video Ads". */
const literatureCategory = z.enum(LIBRARY_CATEGORIES);
/** How-to videos. Stored and signed as this type so a browser player can play them. */
export const LITERATURE_VIDEO_MIME = "video/mp4";
/**
 * A video link has to outlast a viewing, including seeks. Other documents keep
 * the storage helper's 15 minute default. 3600 is the longest that helper allows.
 */
export const LITERATURE_VIDEO_SIGNED_URL_SECONDS = 60 * 60;
const LITERATURE_IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
const ALLOWED_MIME_TYPES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  LITERATURE_VIDEO_MIME,
  ...LITERATURE_IMAGE_MIMES,
]);
/**
 * A blank File.type, or the generic binary type some browsers send instead,
 * is not a format. Images are recovered from the name. MP4 is not: a video
 * is stored only when the type is video/mp4, parameters included.
 */
const IMAGE_EXTENSION_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function literatureExtension(filename: string | undefined): string {
  const base = (filename ?? "").trim().split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/**
 * MIME the library will store. Parameters (`video/mp4;codecs=...`) fold to the
 * base type, the same way an MP4 upload is stored. `image/jpg` is stored as
 * `image/jpeg`. A blank or generic binary type is read from a
 * `.png` / `.jpg` / `.jpeg` / `.webp` name, because some browsers send no
 * image type. A declared type that is not on the allow-list is never replaced
 * by the filename.
 */
export function canonicalLiteratureMime(mimeType: string, filename?: string): string | null {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const normalized = base === "image/jpg" ? "image/jpeg" : base;
  if (ALLOWED_MIME_TYPES.has(normalized)) return normalized;
  const blank = normalized === "" || normalized === "application/octet-stream";
  if (!blank) return null;
  const inferred = IMAGE_EXTENSION_MIME[literatureExtension(filename)];
  return inferred && ALLOWED_MIME_TYPES.has(inferred) ? inferred : null;
}

/**
 * Seconds to pass to the signed-URL helper for this object, or undefined to
 * keep that helper's default. Only MP4 asks for the longer lifetime.
 */
export function literatureSignedUrlSeconds(mimeType: string | null | undefined): number | undefined {
  const base = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return base === LITERATURE_VIDEO_MIME ? LITERATURE_VIDEO_SIGNED_URL_SECONDS : undefined;
}

function decodeBase64(value: string) {
  const raw = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  const buffer = Buffer.from(raw, "base64");
  if (!buffer.length || buffer.length > MAX_FILE_BYTES) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Literature file must be between 1 byte and 24 MB." });
  }
  return buffer;
}

function safeFilename(filename: string) {
  const trimmed = filename.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return trimmed || "affiliate-literature";
}

/** Internal documents and affiliate documents share one private prefix. */
function literatureFileKey(filename: string) {
  return `${LIBRARY_DOCUMENT_FILE_PREFIX}${Date.now()}_${filename}`;
}

/**
 * tRPC has no logger of its own, so a failed database statement inside this
 * router used to reach the admin library as a bare 500 with nothing in the
 * Railway log. Every procedure here goes through this wrapper: it writes the
 * procedure name and the driver's own message (the "Failed query: select ..."
 * wrapper hides it on `cause`), then rethrows so the caller still sees the
 * failure.
 *
 * An admin gets the missing-SQL hint for a hand-run migration; anyone else gets
 * a plain internal error, so a schema detail is never shown to a non-admin.
 */
async function logged<T>(procedure: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const detail = describedDatabaseError(error);
    console.error(`[affiliate-literature] ${procedure} failed:`, detail);
    if (error instanceof LibrarySchemaError) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
    }
    // Only the columns and the table this file adds are worth a hint. A missing
    // base column means the library itself is wrong, and naming 0269 would send
    // an admin to the wrong SQL.
    if (
      missingLiteratureColumns(error).length > 0 ||
      /ER_NO_SUCH_TABLE|1146|doesn't exist|does not exist/i.test(detail)
    ) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `The document library is missing something in the database. Run ${LIBRARY_VISIBILITY_MIGRATION} in TiDB.`,
      });
    }
    throw error;
  }
}

export const affiliateLiteratureRouter = router({
  /**
   * The admin library list. Reads named columns rather than `select()`, so a
   * deploy that lands before docs/sql/0269 still returns rows: a missing
   * visibility/toggle column reads as internal and never-toggled, which is what
   * those columns would have defaulted to anyway.
   */
  adminList: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [];
    return logged("adminList", () => readLiteratureRows((columns) => db
      .select(columns)
      .from(affiliateLiterature)
      .orderBy(desc(affiliateLiterature.createdAt))));
  }),

  adminUpload: adminProcedure
    .input(z.object({
      title: z.string().trim().min(1).max(255),
      description: z.string().trim().max(2000).nullable().optional(),
      category: literatureCategory.default("General"),
      filename: z.string().trim().min(1).max(255),
      // Empty is allowed: some browsers leave File.type blank for a PNG, JPEG, or WebP.
      mimeType: z.string().max(128),
      dataBase64: z.string().min(1),
      /**
       * The admin page's "Affiliate library" checkbox. Off (the default) stores
       * the document as internal: admins only. On also shows it to signed-in
       * affiliates. Neither value makes a document public.
       */
      inAffiliateLibrary: z.boolean().default(false),
    }))
    .mutation(async ({ ctx, input }) => {
      const mimeType = canonicalLiteratureMime(input.mimeType, input.filename);
      if (!mimeType) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Supported files: PDF, DOCX, XLSX, PPTX, TXT, MP4, PNG, JPEG, or WebP.",
        });
      }
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const buffer = decodeBase64(input.dataBase64);
      const filename = safeFilename(input.filename);
      const fileKey = literatureFileKey(filename);
      // Content-Type is stored with the object. signedLiterature hands the
      // browser a Supabase signed URL, and that URL is served back as this type.
      const stored = await storagePut(fileKey, buffer, mimeType);
      const values = {
        title: input.title,
        description: input.description?.trim() || null,
        category: input.category,
        filename,
        fileKey: stored.key,
        url: stored.url,
        mimeType,
        sizeBytes: buffer.length,
        isPublished: input.inAffiliateLibrary,
        visibility: visibilityForAffiliateLibrarySwitch(input.inAffiliateLibrary),
        affiliateToggledAt: input.inAffiliateLibrary ? new Date() : null,
        affiliateToggledBy: input.inAffiliateLibrary ? ctx.user.id : null,
        affiliateToggledByName: input.inAffiliateLibrary ? ctx.user.name ?? null : null,
        uploadedBy: ctx.user.id,
      };
      const inserted = await logged("adminUpload", () => writeLiteratureRow({
        procedure: "adminUpload",
        values,
        // An internal document needs no optional column; an affiliate one must
        // record the toggle, so it waits for docs/sql/0269 rather than half-saving.
        requireColumns: input.inAffiliateLibrary ? ["visibility", "affiliateToggledAt", "affiliateToggledBy"] : [],
        write: (next) => db.insert(affiliateLiterature).values(next as typeof values),
      }));
      return { id: (inserted[0] as any)?.insertId, url: stored.url };
    }),

  /**
   * Rename a document or move it to another allowed category after upload.
   * Title and category are optional so an admin can send either one.
   * The existing visibility, description, and sort fields stay, so the
   * Affiliate library checkbox and older admin pages keep working. A
   * title or category edit does not change visibility.
   */
  adminUpdate: adminProcedure
    .input(z.object({
      id: z.number().int(),
      title: z.string().trim().min(1).max(255).optional(),
      description: z.string().trim().max(2000).nullable().optional(),
      category: literatureCategory.optional(),
      /**
       * The single control for the "Affiliate library" checkbox. It writes the
       * visibility, the legacy isPublished flag, and the who/when audit in one
       * row update, so the three can never disagree.
       */
      inAffiliateLibrary: z.boolean().optional(),
      sortOrder: z.number().int().min(0).max(100000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const { id, inAffiliateLibrary, ...patch } = input;
      const values: Record<string, unknown> = { ...patch };
      if (inAffiliateLibrary !== undefined) {
        const visibility: LibraryVisibility = visibilityForAffiliateLibrarySwitch(inAffiliateLibrary);
        Object.assign(values, {
          visibility,
          isPublished: inAffiliateLibrary,
          affiliateToggledAt: new Date(),
          affiliateToggledBy: ctx.user.id,
          affiliateToggledByName: ctx.user.name ?? null,
        });
      }
      if (!Object.keys(values).length) return { id };
      await logged("adminUpdate", () => writeLiteratureRow({
        procedure: "adminUpdate",
        values,
        // Toggling without the visibility columns would leave the audit trail
        // half-written, so the toggle is refused until 0269 has run.
        requireColumns: inAffiliateLibrary !== undefined
          ? ["visibility", "affiliateToggledAt", "affiliateToggledBy"]
          : [],
        write: (next) => db.update(affiliateLiterature).set(next).where(eq(affiliateLiterature.id, id)),
      }));
      return { id };
    }),

  adminDelete: adminProcedure
    .input(z.object({ id: z.number().int() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      await logged("adminDelete", () => db.delete(affiliateLiterature).where(eq(affiliateLiterature.id, input.id)));
      return { id: input.id };
    }),
});
