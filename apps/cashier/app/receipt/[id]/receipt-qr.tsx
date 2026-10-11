"use client";
import { QRCodeSVG } from "qrcode.react";

export function ReceiptQr({ value }: { value: string }) {
  return <QRCodeSVG value={value} size={84} level="M" marginSize={0} />;
}
