"use client";

import { Download, QrCode } from "lucide-react";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CARD_PX, CARD_QR_PX, drawTableCard, fileSlug } from "@/lib/admin/qr-card";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin;

function downloadCanvas(canvas: HTMLCanvasElement, fileName: string): void {
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = fileName;
  link.click();
}

/** "QR-kód" button + dialog with the table's QR and PNG downloads (plain QR and 10 × 10 cm card). */
export function TableQrButton({
  url,
  tableLabel,
  restaurantName,
  disabled,
}: {
  url: string;
  tableLabel: string;
  restaurantName: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const exportRef = useRef<HTMLCanvasElement>(null);
  const cardQrRef = useRef<HTMLCanvasElement>(null);
  const baseName = `${fileSlug(restaurantName)}-${fileSlug(tableLabel)}`;

  const downloadQr = () => {
    if (!exportRef.current) return toast.error(t.tables.downloadFailed);
    downloadCanvas(exportRef.current, `${baseName}-qr.png`);
  };

  const downloadCard = async () => {
    try {
      const qr = cardQrRef.current;
      if (!qr) throw new Error("qr canvas missing");
      await document.fonts.ready;
      const canvas = document.createElement("canvas");
      canvas.width = CARD_PX;
      canvas.height = CARD_PX;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      drawTableCard(ctx, qr, {
        restaurantName,
        tableLabel,
        lineHu: hu.admin.print.scanHu,
        lineEn: hu.admin.print.scanEn,
        fontFamily: getComputedStyle(document.body).fontFamily,
      });
      downloadCanvas(canvas, `${baseName}-kartya.png`);
    } catch {
      toast.error(t.tables.downloadFailed);
    }
  };

  return (
    <>
      <Button variant="outline" className="h-9" disabled={disabled} onClick={() => setOpen(true)}>
        <QrCode strokeWidth={1.5} aria-hidden />
        {t.tables.qr}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t.tables.qrTitle(tableLabel)}</DialogTitle>
            <DialogDescription>{t.tables.qrDescription}</DialogDescription>
          </DialogHeader>
          <div className="grid justify-items-center gap-3">
            <QRCodeSVG
              value={url}
              size={240}
              level="H"
              marginSize={2}
              role="img"
              aria-label={t.tables.qrAlt(tableLabel)}
              className="rounded-md border border-border"
            />
            <p className="max-w-full break-all text-center font-mono text-xs text-muted-foreground">{url}</p>
            {/* Export sources: the plain PNG keeps the 4-module quiet zone; on the card the white card is the quiet zone. */}
            <QRCodeCanvas ref={exportRef} value={url} size={1000} level="H" marginSize={4} className="hidden" aria-hidden />
            <QRCodeCanvas ref={cardQrRef} value={url} size={CARD_QR_PX} level="H" marginSize={0} className="hidden" aria-hidden />
          </div>
          <DialogFooter className="flex-wrap gap-2 sm:justify-center">
            <Button variant="outline" className="h-10" onClick={downloadQr}>
              <Download strokeWidth={1.5} aria-hidden />
              {t.tables.downloadQr}
            </Button>
            <Button className="h-10" onClick={downloadCard}>
              <Download strokeWidth={1.5} aria-hidden />
              {t.tables.downloadCard}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
