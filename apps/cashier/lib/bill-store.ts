"use client";
/**
 * The bill being rung up, in client memory.
 *
 * Totals are computed locally with the SAME `computeBill()` the server uses,
 * so the screen updates on the scan itself (no round trip). A debounced server
 * quote then replaces them with the authoritative figures, which add
 * promotions the till cannot know about. The server never trusts these
 * numbers — checkout re-prices from the database.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { computeBill, paise, type ComputedBill, type Paise } from "@aisle/core/client";
import type { ProductCard, QuoteResult, TillCustomer } from "./types";

export type CapturedVia = "qr_handoff" | "scan" | "manual" | "lookup";

export interface BillLine {
  key: string;
  card: ProductCard;
  quantity: number;
  capturedVia: CapturedVia;
  lineDiscount: number;
  discountReason?: string;
  addedAt: number;
}

interface BillState {
  lines: BillLine[];
  customer: TillCustomer | null;
  handoff: { cartId: string; cartTokenId: string } | null;
  bags: number;
  billDiscount: number;
  billDiscountReason?: string;
  startedAt: number | null;
  requestId: string;
  lastKey: string | null;
  /** Bumped on every change; a server quote is only applied if it matches. */
  rev: number;
  quote: { rev: number; data: QuoteResult } | null;

  add: (card: ProductCard, via: CapturedVia, qty?: number) => string;
  setQty: (key: string, qty: number) => void;
  bumpLast: (delta: number) => void;
  remove: (key: string) => void;
  removeLast: () => void;
  setLineDiscount: (key: string, amount: number, reason?: string) => void;
  setCustomer: (c: TillCustomer | null) => void;
  loadHandoff: (h: { cartId: string; cartTokenId: string; lines: Array<{ card: ProductCard; quantity: number }>; customer: TillCustomer | null }) => void;
  setBags: (n: number) => void;
  setBillDiscount: (amount: number, reason?: string) => void;
  setQuote: (rev: number, data: QuoteResult) => void;
  restore: (s: { lines: BillLine[]; customer: TillCustomer | null; handoff: BillState["handoff"] }) => void;
  reset: () => void;
}

const newRequestId = () => `till_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
const newKey = () => Math.random().toString(36).slice(2, 10);

const fresh = () => ({
  lines: [] as BillLine[],
  customer: null,
  handoff: null,
  bags: 0,
  billDiscount: 0,
  billDiscountReason: undefined,
  startedAt: null,
  requestId: newRequestId(),
  lastKey: null,
  quote: null,
});

/**
 * Persisted to localStorage so a browser refresh, crash or accidental tab
 * close mid-sale does not lose the customer's bill. The idempotency key
 * (requestId) is persisted too: if the till crashed after the server
 * committed a sale but before the screen updated, resubmitting returns the
 * original bill instead of charging twice.
 */
export const useBill = create<BillState>()(
  persist(
    (set, get) => ({
  ...fresh(),
  rev: 0,

  add: (card, via, qty = 1) => {
    const existing = get().lines.find((l) => l.card.id === card.id && l.lineDiscount === 0);
    if (existing) {
      // Scanning the same item again increments the line: one row per product
      // is what the customer expects to read on the receipt.
      set((s) => ({
        lines: s.lines.map((l) => (l.key === existing.key ? { ...l, quantity: l.quantity + qty } : l)),
        lastKey: existing.key,
        rev: s.rev + 1,
      }));
      return existing.key;
    }
    const key = newKey();
    set((s) => ({
      lines: [...s.lines, { key, card, quantity: qty, capturedVia: via, lineDiscount: 0, addedAt: Date.now() }],
      lastKey: key,
      startedAt: s.startedAt ?? Date.now(),
      rev: s.rev + 1,
    }));
    return key;
  },
  setQty: (key, qty) =>
    set((s) => ({
      lines: qty <= 0 ? s.lines.filter((l) => l.key !== key) : s.lines.map((l) => (l.key === key ? { ...l, quantity: qty } : l)),
      rev: s.rev + 1,
    })),
  bumpLast: (delta) => {
    const { lastKey, lines } = get();
    const line = lines.find((l) => l.key === lastKey) ?? lines[lines.length - 1];
    if (line) get().setQty(line.key, line.quantity + delta);
  },
  remove: (key) => set((s) => ({ lines: s.lines.filter((l) => l.key !== key), rev: s.rev + 1 })),
  removeLast: () => {
    const { lines } = get();
    const last = lines[lines.length - 1];
    if (last) get().remove(last.key);
  },
  setLineDiscount: (key, amount, reason) =>
    set((s) => ({ lines: s.lines.map((l) => (l.key === key ? { ...l, lineDiscount: Math.max(0, Math.round(amount)), discountReason: reason } : l)), rev: s.rev + 1 })),
  setCustomer: (customer) => set((s) => ({ customer, rev: s.rev + 1 })),
  loadHandoff: (h) =>
    set((s) => {
      // The cart replaces nothing already scanned; it merges in.
      const lines = [...s.lines];
      for (const item of h.lines) {
        const idx = lines.findIndex((l) => l.card.id === item.card.id);
        if (idx >= 0) lines[idx] = { ...lines[idx]!, quantity: lines[idx]!.quantity + item.quantity };
        else lines.push({ key: newKey(), card: item.card, quantity: item.quantity, capturedVia: "qr_handoff", lineDiscount: 0, addedAt: Date.now() });
      }
      return {
        lines,
        handoff: { cartId: h.cartId, cartTokenId: h.cartTokenId },
        customer: h.customer ?? s.customer,
        startedAt: s.startedAt ?? Date.now(),
        lastKey: lines[lines.length - 1]?.key ?? null,
        rev: s.rev + 1,
      };
    }),
  setBags: (bags) => set((s) => ({ bags: Math.max(0, Math.min(20, bags)), rev: s.rev + 1 })),
  setBillDiscount: (billDiscount, billDiscountReason) => set((s) => ({ billDiscount: Math.max(0, Math.round(billDiscount)), billDiscountReason, rev: s.rev + 1 })),
  setQuote: (rev, data) => {
    if (get().rev === rev) set({ quote: { rev, data } });
  },
  restore: ({ lines, customer, handoff }) => set((s) => ({ ...fresh(), lines, customer, handoff, startedAt: Date.now(), lastKey: lines[lines.length - 1]?.key ?? null, rev: s.rev + 1 })),
  reset: () => set((s) => ({ ...fresh(), rev: s.rev + 1 })),
    }),
    {
      name: "aisle-till-bill",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // Rehydrated manually after mount, so server and client first render match.
      skipHydration: true,
      partialize: (s) => ({
        lines: s.lines,
        customer: s.customer,
        handoff: s.handoff,
        bags: s.bags,
        billDiscount: s.billDiscount,
        billDiscountReason: s.billDiscountReason,
        startedAt: s.startedAt,
        requestId: s.requestId,
        lastKey: s.lastKey,
      }),
      onRehydrateStorage: () => (state) => {
        // Force a fresh server quote for whatever was restored.
        if (state) useBill.setState((s) => ({ rev: s.rev + 1, quote: null }));
      },
    },
  ),
);

/** Lines in the shape the API expects. */
export const apiLines = (lines: BillLine[]) =>
  lines.map((l) => ({
    productId: l.card.id,
    quantity: l.quantity,
    capturedVia: l.capturedVia,
    ...(l.lineDiscount > 0 ? { lineDiscount: l.lineDiscount, discountReason: l.discountReason } : {}),
  }));

const BAG = { unitPrice: paise(500), gstSlab: "GST_18" as const, hsnCode: "4819" };

/** Instant local bill (no promotions) for the frame before the server quote lands. */
export function localBill(state: Pick<BillState, "lines" | "bags" | "billDiscount">): ComputedBill | null {
  if (state.lines.length === 0) return null;
  try {
    return computeBill({
      lines: state.lines.map((l) => ({
        productId: l.card.id,
        gtin: l.card.gtin,
        sku: l.card.sku,
        name: l.card.name,
        categoryId: l.card.categoryId,
        quantity: l.quantity,
        unitOfMeasure: l.card.unitOfMeasure,
        unitPrice: l.card.price,
        mrp: l.card.mrp,
        gstSlab: l.card.gstSlab,
        lineDiscount: paise(l.lineDiscount),
        capturedVia: l.capturedVia,
      })),
      billDiscount: paise(state.billDiscount),
      ...(state.bags > 0 ? { bags: { count: state.bags, ...BAG } } : {}),
      isInterState: false,
    });
  } catch {
    return null;
  }
}

/** The figures to show: the server quote if it is current, else the local computation. */
export function useDisplayedBill(): { bill: ComputedBill | null; quote: QuoteResult | null; syncing: boolean } {
  const state = useBill();
  const current = state.quote && state.quote.rev === state.rev ? state.quote.data : null;
  if (current) return { bill: current.bill, quote: current, syncing: false };
  return { bill: localBill(state), quote: state.quote?.data ?? null, syncing: state.lines.length > 0 };
}

export type { Paise };
