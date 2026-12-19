import PDFDocument from "pdfkit";

/**
 * A customer-facing PDF of one saved design.
 *
 * The source is the saved plan: its name, room, and placed cabinets (the same
 * records a 2020 Design import lands in). There is no second design format.
 * A missing plan returns null so the caller skips the attachment.
 */

export type DesignPdfCabinet = {
  code: string | null;
  name: string | null;
  width: number | null;
  height: number | null;
  depth: number | null;
  qty: number;
};

export type OrderDesignPdfInput = {
  designName: string;
  roomLabel?: string | null;
  roomType?: string | null;
  styleName?: string | null;
  cabinets: DesignPdfCabinet[];
  brand?: string;
  /** Optional rendered preview already loaded by the caller. Never fetched here. */
  preview?: Buffer | null;
};

const NAVY = "#172033";
const GOLD = "#B5893D";
const MUTED = "#526074";

type PlacedLike = {
  masterCode?: unknown;
  code?: unknown;
  rawCode?: unknown;
  sku?: unknown;
  name?: unknown;
  description?: unknown;
  width?: unknown;
  height?: unknown;
  depth?: unknown;
  qty?: unknown;
  quantity?: unknown;
};

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function numberOrNull(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function qtyOf(item: PlacedLike): number {
  const qty = numberOrNull(item.qty ?? item.quantity);
  if (qty == null || qty <= 0) return 1;
  return Math.min(999, Math.round(qty));
}

/** One placed cabinet, or null when the entry has no code and no name. */
export function designCabinetFromPlaced(value: unknown): DesignPdfCabinet | null {
  if (!value || typeof value !== "object") return null;
  const item = value as PlacedLike;
  const code = text(item.masterCode) ?? text(item.code) ?? text(item.rawCode) ?? text(item.sku);
  const name = text(item.description) ?? text(item.name);
  if (!code && !name) return null;
  return {
    code,
    name,
    width: numberOrNull(item.width),
    height: numberOrNull(item.height),
    depth: numberOrNull(item.depth),
    qty: qtyOf(item),
  };
}

/**
 * Build the PDF input from a saved kitchen_designs row.
 * Returns null only when there is no design row to read.
 */
export function savedDesignPdfInput(design: {
  name?: string | null;
  roomLabel?: string | null;
  roomType?: string | null;
  placedCabinets?: unknown;
} | null | undefined, styleName?: string | null): OrderDesignPdfInput | null {
  if (!design) return null;
  const placed = Array.isArray(design.placedCabinets) ? design.placedCabinets : [];
  const grouped = new Map<string, DesignPdfCabinet>();
  for (const entry of placed) {
    const cabinet = designCabinetFromPlaced(entry);
    if (!cabinet) continue;
    const key = `${cabinet.code ?? ""}|${cabinet.name ?? ""}|${cabinet.width ?? ""}|${cabinet.height ?? ""}|${cabinet.depth ?? ""}`;
    const existing = grouped.get(key);
    if (existing) existing.qty += cabinet.qty;
    else grouped.set(key, { ...cabinet });
  }
  return {
    designName: text(design.name) ?? "Saved design",
    roomLabel: text(design.roomLabel),
    roomType: text(design.roomType),
    styleName: text(styleName),
    cabinets: Array.from(grouped.values()),
  };
}

function sizeLabel(cabinet: DesignPdfCabinet): string {
  const parts = [cabinet.width, cabinet.height, cabinet.depth].map((value) => (value == null ? null : `${value}`));
  if (parts.every((part) => part == null)) return "";
  return parts.map((part) => part ?? "—").join(" × ");
}

export async function createOrderDesignPdf(input: OrderDesignPdfInput): Promise<Buffer> {
  const brand = input.brand?.trim() || "Old Guys Cabinetry";
  const doc = new PDFDocument({
    size: "LETTER",
    margin: 48,
    compress: false,
    info: { Title: input.designName, Author: brand },
  });
  const buffers: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => buffers.push(chunk));
  const complete = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);
  });

  const left = 48;
  const width = 516;
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(18).text(brand, left, 48, { width: 320 });
  doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(9).text("SAVED DESIGN", left, 72);
  doc.moveTo(left, 92).lineTo(left + width, 92).lineWidth(2.5).strokeColor(GOLD).stroke();
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20).text(input.designName, left, 108, { width });

  const meta = [
    input.roomType ? `Room: ${input.roomType}` : null,
    input.roomLabel ? `Label: ${input.roomLabel}` : null,
    input.styleName ? `Door style: ${input.styleName}` : null,
  ].filter(Boolean).join("  ·  ");
  let y = 140;
  if (meta) {
    doc.fillColor(MUTED).font("Helvetica").fontSize(11).text(meta, left, y, { width });
    y += 22;
  }
  doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(
    "Taken from the saved plan for this order, including any cabinets imported from 2020 Design.",
    left,
    y,
    { width },
  );
  y += 36;

  if (input.preview && input.preview.length > 0) {
    try {
      doc.image(input.preview, left, y, { fit: [width, 220] });
      y += 232;
    } catch {
      // An unreadable preview never blocks the cabinet list.
    }
  }

  doc.rect(left, y, width, 22).fill(NAVY);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(9);
  doc.text("CODE", left + 12, y + 7, { width: 110, lineBreak: false });
  doc.text("ITEM", left + 130, y + 7, { width: 250, lineBreak: false });
  doc.text("QTY", left + 430, y + 7, { width: 70, align: "right", lineBreak: false });
  y += 22;

  if (input.cabinets.length === 0) {
    doc.fillColor(MUTED).font("Helvetica").fontSize(11).text("This saved design has no placed cabinets.", left + 12, y + 12, { width: width - 24 });
  } else {
    for (const cabinet of input.cabinets) {
      if (y > 720) {
        doc.addPage();
        y = 48;
      }
      const item = [cabinet.name, sizeLabel(cabinet)].filter(Boolean).join("  ·  ") || "Cabinet";
      doc.fillColor(NAVY).font("Helvetica").fontSize(10).text(cabinet.code ?? "—", left + 12, y + 8, { width: 110 });
      doc.text(item, left + 130, y + 8, { width: 290 });
      doc.text(String(cabinet.qty), left + 430, y + 8, { width: 70, align: "right" });
      const rowHeight = Math.max(26, doc.heightOfString(item, { width: 290 }) + 14);
      doc.moveTo(left, y + rowHeight).lineTo(left + width, y + rowHeight).lineWidth(0.4).strokeColor("#DCE0E6").stroke();
      y += rowHeight;
    }
  }

  doc.end();
  return complete;
}

/**
 * Load a public https preview. Private hosts and non-images are skipped.
 * Failures return null. Callers that are tests should not call this.
 */
export async function loadPublicDesignImage(url: string | null | undefined): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const privateIpv4 = /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host);
    if (parsed.protocol !== "https:" || host === "localhost" || host.endsWith(".localhost") || privateIpv4) return null;
    const response = await fetch(parsed, { signal: AbortSignal.timeout(4000) });
    const contentType = response.headers.get("content-type") ?? "";
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (!response.ok || !contentType.startsWith("image/") || contentLength > 2_000_000) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= 2_000_000 ? bytes : null;
  } catch {
    return null;
  }
}
