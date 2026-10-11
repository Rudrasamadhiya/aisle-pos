"use client";
import { useEffect } from "react";

/** Opens the print dialog once the receipt (and its QR) has rendered. */
export function PrintOnLoad() {
  useEffect(() => {
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, []);
  return null;
}
