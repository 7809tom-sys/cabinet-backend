import PDFDocument from "pdfkit";

/**
 * The invoice must carry this sentence. The phrase "thirty percent (30%)" is
 * the required wording. The offer text and any Stripe coupon are notes only:
 * they never change the printed total and never invent a discount amount.
 */
export const INVOICE_RESTOCKING_FEE_TERMS =
  "A cancellation or return after this order has entered fulfillment is subject to a restocking fee of thirty percent (30%).";

export type OrderInvoicePdfLine = {
  description: string;
  qty: number;
  /** Line total in cents. Never a made-up discount. */
  amountCents: number;
};

export type OrderInvoicePdfInput = {
  invoiceNumber: string;
  orderNumber: string;
  /** Calendar date in UTC, YYYY-MM-DD. */
  issuedOn: string;
  customerName: string;
  customerEmail?: string | null;
  brand?: string;
  lines: OrderInvoicePdfLine[];
  merchandiseCents: number;
  freightCents: number;
  taxCents: number;
  totalCents: number;
  offerText?: string | null;
  couponLabel?: string | null;
};

const NAVY = "#172033";
const GOLD = "#B5893D";
const MUTED = "#526074";

export function formatInvoiceUsd(cents: number): string {
  const amount = Number.isFinite(cents) ? cents / 100 : 0;
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export async function createOrderInvoicePdf(input: OrderInvoicePdfInput): Promise<Buffer> {
  const brand = input.brand?.trim() || "Old Guys Cabinetry";
  const doc = new PDFDocument({
    size: "LETTER",
    margin: 48,
    compress: false,
    info: { Title: `Invoice ${input.invoiceNumber}`, Author: brand },
  });
  const buffers: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => buffers.push(chunk));
  const complete = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);
  });

  const left = 48;
  const width = 516;
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(18).text(brand, left, 48, { width: 280 });
  doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(9).text("CABINET ORDER · INVOICE", left, 72, { width: 280 });
  doc.moveTo(left, 96).lineTo(left + width, 96).lineWidth(2.5).strokeColor(GOLD).stroke();

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(22).text("Invoice", left, 112);
  doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(input.invoiceNumber, 360, 116, { width: 204, align: "right" });
  doc.text(`Order ${input.orderNumber}`, 360, 130, { width: 204, align: "right" });
  doc.text(`Issued ${input.issuedOn} UTC`, 360, 144, { width: 204, align: "right" });

  doc.roundedRect(left, 168, width, 58, 6).fillAndStroke("#F6F7F8", "#DCE0E6");
  doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(9).text("BILL TO", left + 14, 178);
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(13).text(input.customerName || "Customer", left + 14, 194, { width: width - 28 });
  if (input.customerEmail) {
    doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(input.customerEmail, left + 14, 212, { width: width - 28 });
  }

  let y = 246;
  const drawHeader = () => {
    doc.rect(left, y, width, 22).fill(NAVY);
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(9);
    doc.text("DESCRIPTION", left + 12, y + 7, { width: 300, lineBreak: false });
    doc.text("QTY", left + 320, y + 7, { width: 40, align: "right", lineBreak: false });
    doc.text("AMOUNT", left + 380, y + 7, { width: 124, align: "right", lineBreak: false });
    y += 22;
  };
  drawHeader();

  const ensureRoom = (needed: number) => {
    if (y + needed < 740) return;
    doc.addPage();
    y = 48;
    drawHeader();
  };

  const lines = input.lines.length > 0
    ? input.lines
    : [{ description: `Order ${input.orderNumber}`, qty: 1, amountCents: input.merchandiseCents }];
  for (const line of lines) {
    ensureRoom(28);
    doc.fillColor(NAVY).font("Helvetica").fontSize(10).text(line.description, left + 12, y + 8, { width: 300 });
    const rowHeight = Math.max(28, doc.heightOfString(line.description, { width: 300 }) + 16);
    doc.text(String(line.qty), left + 320, y + 8, { width: 40, align: "right" });
    doc.font("Helvetica-Bold").text(formatInvoiceUsd(line.amountCents), left + 380, y + 8, { width: 124, align: "right" });
    doc.moveTo(left, y + rowHeight).lineTo(left + width, y + rowHeight).lineWidth(0.4).strokeColor("#DCE0E6").stroke();
    y += rowHeight;
  }

  const totals: Array<[string, number, boolean]> = [
    ["Merchandise", input.merchandiseCents, false],
    ["Freight", input.freightCents, false],
    ["Sales tax", input.taxCents, false],
    ["Amount due", input.totalCents, true],
  ];
  ensureRoom(120);
  y += 10;
  for (const [label, cents, strong] of totals) {
    doc.fillColor(strong ? NAVY : MUTED).font(strong ? "Helvetica-Bold" : "Helvetica").fontSize(strong ? 12 : 10);
    doc.text(label, left + 280, y, { width: 110, align: "right" });
    doc.text(formatInvoiceUsd(cents), left + 400, y, { width: 104, align: "right" });
    y += strong ? 20 : 16;
  }

  const offer = input.offerText?.trim();
  const coupon = input.couponLabel?.trim();
  if (offer || coupon) {
    ensureRoom(70);
    y += 8;
    doc.fillColor(GOLD).rect(left, y, 3, 36).fill();
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(10).text("Offer", left + 12, y);
    const note = [
      offer ? offer : null,
      coupon ? `Stripe coupon applied at checkout: ${coupon}. This invoice total is the order total before that coupon.` : null,
    ].filter(Boolean).join(" ");
    doc.font("Helvetica").fontSize(10).text(note, left + 12, y + 14, { width: width - 24 });
    y += 48;
  }

  ensureRoom(72);
  y += 12;
  doc.fillColor(GOLD).rect(left, y, 3, 48).fill();
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(10).text("Terms", left + 12, y);
  doc.font("Helvetica").fontSize(10).fillColor(NAVY).text(INVOICE_RESTOCKING_FEE_TERMS, left + 12, y + 16, { width: width - 24 });

  doc.end();
  return complete;
}
