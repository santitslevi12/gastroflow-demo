import { describe, expect, it } from "vitest";
import { CARD_PX, CARD_QR_PX, drawTableCard, fileSlug, guestTableUrl } from "@/lib/admin/qr-card";

describe("QR card helpers", () => {
  it("builds the guest URL without double slashes", () => {
    expect(guestTableUrl("https://gf.example/", "korzo-bisztro", "A".repeat(32))).toBe(
      `https://gf.example/r/korzo-bisztro/t/${"A".repeat(32)}`,
    );
    expect(guestTableUrl("http://localhost:3000", "x-y-z", "tok_en-123456789012345678")).toBe(
      "http://localhost:3000/r/x-y-z/t/tok_en-123456789012345678",
    );
  });

  it("makes ASCII file names from Hungarian text", () => {
    expect(fileSlug("Korzó Bisztró")).toBe("korzo-bisztro");
    expect(fileSlug("Terasz – Asztal 12 (ablak)")).toBe("terasz-asztal-12-ablak");
    expect(fileSlug("ŐŰ!!")).toBe("ou");
    expect(fileSlug("***")).toBe("asztal");
  });

  it("is 10 cm at 300 dpi and draws the QR at least 5 cm, fully inside the card", () => {
    expect(CARD_PX).toBe(Math.round((100 / 25.4) * 300));
    expect((CARD_QR_PX / 300) * 2.54).toBeGreaterThanOrEqual(5);

    const images: number[][] = [];
    const texts: string[] = [];
    const ctx = {
      fillStyle: "",
      font: "",
      textAlign: "left" as CanvasTextAlign,
      textBaseline: "alphabetic" as CanvasTextBaseline,
      imageSmoothingEnabled: true,
      fillRect: () => {},
      fillText: (text: string) => texts.push(text),
      measureText: (text: string) => ({ width: text.length * 30 }),
      drawImage: (_image: CanvasImageSource, x: number, y: number, w: number, h: number) => images.push([x, y, w, h]),
    };
    drawTableCard(ctx, {} as CanvasImageSource, {
      restaurantName: "Korzó Bisztró",
      tableLabel: "Asztal 4",
      lineHu: "Olvasd be, és rendelj a telefonodról.",
      lineEn: "Scan to order from your phone.",
      fontFamily: "sans-serif",
    });
    expect(texts).toEqual(["Korzó Bisztró", "Asztal 4", "Olvasd be, és rendelj a telefonodról.", "Scan to order from your phone."]);
    const [[x, y, w, h]] = images;
    expect([w, h]).toEqual([CARD_QR_PX, CARD_QR_PX]);
    expect(x).toBeGreaterThan(0);
    expect(x + w).toBeLessThan(CARD_PX);
    expect(y + h).toBeLessThan(CARD_PX - 150);
    expect(ctx.imageSmoothingEnabled).toBe(false);
  });
});
