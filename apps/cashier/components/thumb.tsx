"use client";
import Image from "next/image";
import { useState } from "react";
import { Package } from "lucide-react";
import { cn } from "@aisle/ui";

/** Product photo with a fixed box (no layout shift) and an icon fallback. */
export function Thumb({ src, alt, size = 44, className }: { src: string | null | undefined; alt: string; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={cn("relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-white", className)} style={{ width: size, height: size }}>
      {src && !broken ? (
        <Image src={src} alt={alt} fill sizes={`${size}px`} className="object-contain p-0.5" onError={() => setBroken(true)} />
      ) : (
        <Package className="h-1/2 w-1/2 text-slate-400" aria-hidden />
      )}
    </span>
  );
}
