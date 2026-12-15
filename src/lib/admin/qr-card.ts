/**
 * Table QR boards (Phase 5): the guest URL, and the 10 × 10 cm card drawn on a
 * canvas for PNG export (1181 px = 10 cm at 300 dpi). Browser-safe, no I/O.
 * The printable HTML card (admin/tables/print) uses the same proportions.
 */

export const CARD_PX = 1181;
/** QR edge on the card: 650 px ≈ 5.5 cm at 300 dpi (CLAUDE.md: ≥ 5 cm). */
export const CARD_QR_PX = 650;

export function guestTableUrl(appUrl: string, slug: string, qrToken: string): string {
  return `${appUrl.replace(/\/+$/, "")}/r/${slug}/t/${qrToken}`;
}

/** Safe file name part: ASCII letters, digits and dashes. */
export function fileSlug(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "asztal"
  );
}

export interface CardText {
  restaurantName: string;
  tableLabel: string;
  lineHu: string;
  lineEn: string;
  fontFamily: string;
}

interface Ctx {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
  imageSmoothingEnabled: boolean;
}

/** Largest font size (≤ max) at which `text` fits `width`. */
function fitFont(ctx: Ctx, text: string, weight: number, max: number, width: number, family: string): number {
  let size = max;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > 16 && ctx.measureText(text).width > width) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

/** Draws the card on a CARD_PX × CARD_PX context. `qr` is a rendered QR (canvas or image). */
export function drawTableCard(ctx: Ctx, qr: CanvasImageSource, text: CardText): void {
  const center = CARD_PX / 2;
  const inner = CARD_PX - 160;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, CARD_PX, CARD_PX);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = "#6B6860";
  fitFont(ctx, text.restaurantName, 600, 52, inner, text.fontFamily);
  ctx.fillText(text.restaurantName, center, 128);

  ctx.fillStyle = "#18181B";
  fitFont(ctx, text.tableLabel, 700, 104, inner, text.fontFamily);
  ctx.fillText(text.tableLabel, center, 240);

  ctx.imageSmoothingEnabled = false;
  const qrTop = 300;
  ctx.drawImage(qr, center - CARD_QR_PX / 2, qrTop, CARD_QR_PX, CARD_QR_PX);

  ctx.fillStyle = "#18181B";
  fitFont(ctx, text.lineHu, 600, 46, inner, text.fontFamily);
  ctx.fillText(text.lineHu, center, qrTop + CARD_QR_PX + 92);
  ctx.fillStyle = "#6B6860";
  fitFont(ctx, text.lineEn, 400, 40, inner, text.fontFamily);
  ctx.fillText(text.lineEn, center, qrTop + CARD_QR_PX + 150);
}
