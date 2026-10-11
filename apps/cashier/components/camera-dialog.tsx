"use client";
import { useEffect, useRef, useState } from "react";
import { CameraOff } from "lucide-react";
import { Dialog, EmptyState } from "@aisle/ui";

/**
 * Webcam barcode/QR reader for counters without a hardware scanner. Uses
 * ZXing (pure JS, no server round trip). The same reader decodes EAN-13
 * product barcodes and the shopper's cart QR.
 */
export function CameraDialog({ open, onClose, onResult }: { open: boolean; onClose: () => void; onResult: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const lastRef = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    let controls: { stop: () => void } | null = null;
    let cancelled = false;
    setError(null);
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        if (cancelled || !videoRef.current) return;
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: "environment", width: { ideal: 1280 } } },
          videoRef.current,
          (result) => {
            if (!result) return;
            const text = result.getText();
            const now = Date.now();
            // The camera sees the same code 10x a second; accept it once.
            if (lastRef.current && lastRef.current.text === text && now - lastRef.current.at < 2000) return;
            lastRef.current = { text, at: now };
            onResult(text);
          },
        );
      } catch (e) {
        setError(e instanceof Error && e.name === "NotAllowedError" ? "Camera permission was denied. Allow it in the browser's site settings." : "No camera found on this till.");
      }
    })();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [open, onResult]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Camera scan" description="Hold the barcode or the shopper's cart QR up to the camera." size="md">
      {error ? (
        <EmptyState icon={<CameraOff className="h-6 w-6" />} title="Camera unavailable" description={error} />
      ) : (
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={videoRef} className="aspect-video w-full object-cover" muted playsInline />
          {/* Targeting frame + sweeping line */}
          <div aria-hidden className="pointer-events-none absolute inset-[18%_12%] rounded-xl border-2 border-primary/80 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]" style={{ ["--scan-h" as string]: "100%" }}>
            <div className="absolute inset-x-2 top-0 h-0.5 bg-primary shadow-[0_0_12px_2px_rgb(var(--c-primary)/0.8)] motion-safe:animate-[aisle-scanline_2s_ease-in-out_infinite]" />
          </div>
        </div>
      )}
    </Dialog>
  );
}
