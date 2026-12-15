"use client";

import { Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin.print;

export interface PrintCard {
  id: string;
  label: string;
  url: string;
}

/*
 * A4 sheet (210 × 297 mm), four 100 × 100 mm cards edge to edge, centred:
 * cut lines at x = 5 / 105 / 205 mm and y = 48.5 / 148.5 / 248.5 mm. Crop
 * marks sit in the margins only, so no mark ever lands on a card.
 */
const CUT_X = [5, 105, 205];
const CUT_Y = [48.5, 148.5, 248.5];
const MARK = "absolute bg-foreground";

function CropMarks() {
  return (
    <>
      {CUT_X.flatMap((x) => [
        <span key={`t${x}`} className={MARK} style={{ left: `${x - 0.1}mm`, top: `${CUT_Y[0] - 6}mm`, width: "0.2mm", height: "5mm" }} />,
        <span key={`b${x}`} className={MARK} style={{ left: `${x - 0.1}mm`, top: `${CUT_Y[2] + 1}mm`, width: "0.2mm", height: "5mm" }} />,
      ])}
      {CUT_Y.flatMap((y) => [
        <span key={`l${y}`} className={MARK} style={{ top: `${y - 0.1}mm`, left: "0.5mm", width: "3.5mm", height: "0.2mm" }} />,
        <span key={`r${y}`} className={MARK} style={{ top: `${y - 0.1}mm`, left: "206mm", width: "3.5mm", height: "0.2mm" }} />,
      ])}
    </>
  );
}

function Card({ card, restaurantName }: { card: PrintCard; restaurantName: string }) {
  return (
    <div className="flex h-[100mm] w-[100mm] flex-col items-center justify-center gap-[2.5mm] bg-white text-center outline-dashed outline-[0.2mm] outline-border print:outline-none">
      <p className="max-w-[86mm] truncate text-[4.4mm] font-semibold text-muted-foreground">{restaurantName}</p>
      <p className="max-w-[86mm] truncate text-[9mm] leading-none font-bold text-foreground">{card.label}</p>
      <QRCodeSVG
        value={card.url}
        level="H"
        marginSize={0}
        size={208}
        role="img"
        aria-label={hu.admin.tables.qrAlt(card.label)}
        style={{ width: "55mm", height: "55mm" }}
      />
      <div className="grid gap-[1mm]">
        <p className="text-[3.9mm] font-semibold text-foreground">{t.scanHu}</p>
        <p className="text-[3.4mm] text-muted-foreground">{t.scanEn}</p>
      </div>
    </div>
  );
}

export function PrintCards({ cards, restaurantName }: { cards: PrintCard[]; restaurantName: string }) {
  const sheets: PrintCard[][] = [];
  for (let i = 0; i < cards.length; i += 4) sheets.push(cards.slice(i, i + 4));

  return (
    <div className="grid gap-4">
      <style>{`@page { size: A4; margin: 0; } @media print { html, body { background: #fff; } }`}</style>
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Button className="h-10" onClick={() => window.print()} disabled={cards.length === 0}>
          <Printer strokeWidth={1.5} aria-hidden />
          {t.print}
        </Button>
        <p className="text-sm text-muted-foreground tabular-nums">{t.sheets(sheets.length)}</p>
      </div>
      <div className="overflow-x-auto print:overflow-visible">
        <div className="grid gap-6 print:block">
          {sheets.map((sheet, index) => (
            <section
              key={sheet[0].id}
              aria-label={`${index + 1}. A4`}
              className="relative h-[297mm] w-[210mm] shrink-0 border border-border bg-white print:break-after-page print:border-0"
            >
              <CropMarks />
              <div className="absolute grid grid-cols-2" style={{ left: "5mm", top: "48.5mm" }}>
                {sheet.map((card) => (
                  <Card key={card.id} card={card} restaurantName={restaurantName} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
