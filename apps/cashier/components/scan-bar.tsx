"use client";
import { forwardRef, useEffect, useState } from "react";
import { motion, useAnimationControls } from "framer-motion";
import { Camera, Loader2, ScanBarcode, Search } from "lucide-react";
import { Kbd, cn } from "@aisle/ui";

export type ScanBarHandle = HTMLInputElement;

/**
 * The always-focused scan field. A USB/Bluetooth barcode scanner is a
 * keyboard: it types the digits and presses Enter, so it lands here with no
 * drivers. Typing a name instead falls through to product search.
 *
 * Supports a quantity prefix: "6*8901262150125" rings up six.
 */
export const ScanBar = forwardRef<HTMLInputElement, { busy: boolean; onSubmit: (value: string) => void; onCamera: () => void; onLookup: () => void; shakeKey: number }>(
  function ScanBar({ busy, onSubmit, onCamera, onLookup, shakeKey }, ref) {
    const [value, setValue] = useState("");
    const controls = useAnimationControls();
    // A failed scan shakes the field: the "no" gesture, readable at a glance.
    useEffect(() => {
      if (shakeKey > 0) void controls.start({ x: [0, -10, 9, -6, 4, 0], transition: { duration: 0.38 } });
    }, [shakeKey, controls]);

    return (
      <motion.form
        animate={controls}
        onSubmit={(e) => {
          e.preventDefault();
          const v = value.trim();
          if (!v) return;
          onSubmit(v);
          setValue("");
        }}
        className="relative"
      >
        <label htmlFor="scan" className="sr-only">
          Scan a barcode, a shopper's cart QR, or type a product name
        </label>
        <div
          className={cn(
            "group flex h-16 items-center gap-3 rounded-xl border bg-sunken pl-4 pr-2 transition-[border-color,box-shadow] duration-base",
            "border-border focus-within:border-primary focus-within:shadow-[0_0_0_4px_rgb(var(--c-primary)/0.12)]",
          )}
        >
          <span className="relative grid h-9 w-9 place-items-center">
            {busy ? (
              <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden />
            ) : (
              <>
                <ScanBarcode className="h-6 w-6 text-primary" aria-hidden />
                <span aria-hidden className="absolute inset-0 rounded-full bg-primary/25 opacity-0 group-focus-within:animate-pulse-ring" />
              </>
            )}
          </span>
          <input
            ref={ref}
            id="scan"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="Scan item or cart QR — or type a name"
            className="h-full min-w-0 flex-1 bg-transparent font-mono text-xl tracking-wide text-ink outline-none placeholder:font-sans placeholder:text-base placeholder:tracking-normal placeholder:text-ink-faint focus-visible:outline-none"
          />
          <button type="button" onClick={onLookup} className="hidden h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-ink-muted transition-colors hover:bg-raised hover:text-ink sm:flex">
            <Search className="h-4 w-4" aria-hidden /> Lookup <Kbd>F2</Kbd>
          </button>
          <button type="button" onClick={onCamera} className="flex h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-ink-muted transition-colors hover:bg-raised hover:text-ink">
            <Camera className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Camera</span> <Kbd className="hidden sm:inline-flex">F3</Kbd>
          </button>
        </div>
      </motion.form>
    );
  },
);
