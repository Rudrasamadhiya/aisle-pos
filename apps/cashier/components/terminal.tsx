"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { AnimatePresence } from "framer-motion";
import { classifyScanInput } from "@aisle/core/client";
import { TooltipProvider, rupees, toast } from "@aisle/ui";
import { api, ApiError, swrFetcher } from "@/lib/api";
import { apiLines, useBill, useDisplayedBill, type BillLine } from "@/lib/bill-store";
import { beepCart, beepError, beepOk, chime } from "@/lib/feedback";
import { useHotkeys } from "@/lib/hotkeys";
import type { HandoffResult, MeResponse, ProductCard, Sale, TillCustomer } from "@/lib/types";
import { TopBar } from "./top-bar";
import { ScanBar } from "./scan-bar";
import { BillLines } from "./bill-lines";
import { TotalsPanel } from "./totals-panel";
import { PaymentDialog, type Tender } from "./payment-dialog";
import { ApprovalDialog, CustomerDialog, DiscountDialog, HeldDialog, LookupDialog, RecentDialog, ShortcutsDialog } from "./dialogs";
import { CameraDialog } from "./camera-dialog";
import { ShiftDialog } from "./shift-dialog";
import { RequestProductDialog } from "./request-product-dialog";
import { SuccessOverlay } from "./success-overlay";

type DialogKind = "none" | "lookup" | "camera" | "customer" | "held" | "recent" | "shift" | "shortcuts" | "payment" | "discount-line" | "discount-bill" | "approval";

interface PendingApproval {
  reasons: string[];
  run: (approval: { employeeCode: string; pin: string }) => Promise<void>;
}

export function Terminal() {
  const router = useRouter();
  const { data: me, mutate: refreshMe } = useSWR<MeResponse>("/api/me", swrFetcher, { refreshInterval: 30_000 });
  const { data: held, mutate: refreshHeld } = useSWR<{ held: unknown[] }>("/api/held", swrFetcher, { refreshInterval: 20_000 });
  const { bill, quote, syncing } = useDisplayedBill();
  const state = useBill();

  const [dialog, setDialog] = useState<DialogKind>("none");
  const [lookupQuery, setLookupQuery] = useState("");
  const [discountKey, setDiscountKey] = useState<string | null>(null);
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [completed, setCompleted] = useState<Sale | null>(null);
  const [shake, setShake] = useState(0);
  const [live, setLive] = useState<"connecting" | "live" | "offline">("connecting");
  const [requestGtin, setRequestGtin] = useState<string | null>(null);
  const closeRequest = useCallback(() => setRequestGtin(null), []);
  const scanRef = useRef<HTMLInputElement>(null);

  const closeDialog = useCallback(() => setDialog("none"), []);

  // Restore an in-progress bill from before a refresh or crash.
  useEffect(() => {
    void useBill.persist.rehydrate();
  }, []);

  // Keep the scan field focused whenever nothing else needs the keyboard, so
  // a scanner read always lands in the right place.
  useEffect(() => {
    if (dialog === "none" && !completed) {
      const t = setTimeout(() => scanRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
  }, [dialog, completed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog !== "none" || completed) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) scanRef.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dialog, completed]);

  // -- Authoritative server quote, debounced on every bill change ----------
  useEffect(() => {
    if (state.lines.length === 0) return;
    const rev = state.rev;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<{ quote: Parameters<typeof state.setQuote>[1] | null }>("/api/quote", {
        body: { lines: apiLines(state.lines), customerId: state.customer?._id ?? null, billDiscount: state.billDiscount, bagCount: state.bags },
        signal: ctrl.signal,
      })
        .then((r) => r.quote && useBill.getState().setQuote(rev, r.quote))
        .catch((e) => {
          if (e instanceof ApiError && e.code === "product_unavailable") toast.error(e.message);
        });
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.rev]);

  // -- Live price / stock feed (MongoDB change streams over SSE) ------------
  useEffect(() => {
    const es = new EventSource("/api/events");
    // On serverless hosts the stream is recycled every few seconds by design;
    // only say "connecting" if the reconnect doesn't land within a grace period.
    let grace: ReturnType<typeof setTimeout> | null = null;
    es.addEventListener("hello", () => {
      if (grace) clearTimeout(grace);
      grace = null;
      setLive("live");
    });
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) return setLive("offline");
      grace ??= setTimeout(() => setLive("connecting"), 5000);
    };
    es.addEventListener("price", (ev) => {
      const e = JSON.parse((ev as MessageEvent).data) as { productId: string; sellingPrice: number };
      const line = useBill.getState().lines.find((l) => l.card.id === e.productId);
      if (!line || line.card.price === e.sellingPrice) return;
      useBill.setState((s) => ({ lines: s.lines.map((l) => (l.card.id === e.productId ? { ...l, card: { ...l.card, price: e.sellingPrice as never } } : l)), rev: s.rev + 1 }));
      toast.info(`Price changed: ${line.card.name} is now ${rupees(e.sellingPrice)}`);
    });
    es.addEventListener("stock", (ev) => {
      const e = JSON.parse((ev as MessageEvent).data) as { productId: string; available: number; state: ProductCard["stock"]["state"] };
      if (!useBill.getState().lines.some((l) => l.card.id === e.productId)) return;
      useBill.setState((s) => ({ lines: s.lines.map((l) => (l.card.id === e.productId ? { ...l, card: { ...l.card, stock: { available: e.available, state: e.state } } } : l)) }));
    });
    return () => {
      if (grace) clearTimeout(grace);
      es.close();
    };
  }, []);

  // -- Scanning -------------------------------------------------------------
  const fail = useCallback((message: string) => {
    beepError();
    setShake((n) => n + 1);
    toast.error(message);
  }, []);

  const loadHandoff = useCallback((h: HandoffResult) => {
    useBill.getState().loadHandoff({
      cartId: h.cartId,
      cartTokenId: h.cartTokenId,
      lines: h.lines.map((l) => ({ card: l.card, quantity: l.quantity })),
      customer: h.customer ? { _id: h.customer._id, name: h.customer.name ?? null, phone: h.customer.phone, loyaltyTier: h.customer.loyaltyTier, loyaltyPoints: h.customer.loyaltyPoints } : null,
    });
    beepCart();
    const units = h.lines.reduce((s, l) => s + l.quantity, 0);
    toast.success(`Cart loaded: ${h.lines.length} items, ${units} units${h.customer?.name ? ` for ${h.customer.name}` : ""}`, {
      description: [
        h.unavailable.length ? `${h.unavailable.length} item(s) no longer sold were skipped.` : "",
        h.lines.some((l) => l.priceChanged) ? "Some prices changed since they were added — the bill uses today's price." : "",
        "Count the trolley against the screen.",
      ].filter(Boolean).join(" "),
    });
  }, []);

  const handleCode = useCallback(
    async (raw: string) => {
      const m = raw.match(/^(\d{1,3})\s*[*xX]\s*(.+)$/);
      const qty = m ? Math.max(1, Number(m[1])) : 1;
      const code = (m ? m[2]! : raw).trim();
      const kind = classifyScanInput(code);

      if (kind.kind === "unknown") {
        const digits = code.replace(/\D/g, "");
        if (digits.length >= 8 && digits.length === code.length) return fail("Bad read — that barcode failed its check digit. Rescan the item.");
        setLookupQuery(code);
        setDialog("lookup");
        return;
      }

      setBusy(true);
      try {
        if (kind.kind === "cart_token") {
          loadHandoff(await api<HandoffResult>("/api/handoff", { body: { token: kind.value } }));
          return;
        }
        const { card, embedded } = await api<{ card: ProductCard; embedded: { weightG?: number } | null }>(`/api/lookup?code=${encodeURIComponent(code)}`);
        const q = embedded?.weightG && card.unitOfMeasure === "kg" ? embedded.weightG / 1000 : qty;
        useBill.getState().add(card, "scan", q);
        beepOk();
        if (card.stock.state === "out_of_stock") toast.warning(`${card.name}: stock on record is 0. Billing will need a stock correction.`);
      } catch (e) {
        if (e instanceof ApiError && e.code === "unknown_product") {
          beepError();
          setShake((n) => n + 1);
          const unknown = String(e.details?.code ?? code);
          toast.error("This product is not in the store yet", {
            description: "Search by name with F2, or ask a manager to add it.",
            duration: 8000,
            action: { label: "Ask manager to add it", onClick: () => setRequestGtin(unknown) },
          });
        } else fail(e instanceof ApiError ? e.message : "Scan failed");
      } finally {
        setBusy(false);
      }
    },
    [fail, loadHandoff],
  );

  // -- Payment ------------------------------------------------------------
  const submitSale = useCallback(
    async (tenders: Tender[], points: number, approvalCreds?: { employeeCode: string; pin: string }) => {
      const s = useBill.getState();
      setPaying(true);
      try {
        const { sale } = await api<{ sale: Sale }>("/api/checkout", {
          body: {
            clientRequestId: s.requestId,
            lines: apiLines(s.lines),
            customerId: s.customer?._id ?? null,
            cartId: s.handoff?.cartId ?? null,
            cartTokenId: s.handoff?.cartTokenId ?? null,
            billDiscount: s.billDiscount || undefined,
            billDiscountReason: s.billDiscountReason,
            bagCount: s.bags,
            tenders,
            loyaltyPointsToRedeem: points || undefined,
            approval: approvalCreds ?? null,
            startedAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
          },
        });
        chime();
        setDialog("none");
        setApproval(null);
        setCompleted(sale);
        void refreshMe();
      } catch (e) {
        if (e instanceof ApiError && e.code === "approval_required") {
          setApproval({
            reasons: (e.details?.reasons as string[]) ?? [],
            run: async (creds) => {
              setDialog("payment");
              await submitSale(tenders, points, creds);
            },
          });
          setDialog("approval");
        } else if (e instanceof ApiError && e.code === "approval_denied") {
          fail(e.message);
          setDialog("approval");
        } else {
          fail(e instanceof ApiError ? e.message : "Payment could not be recorded. Nothing was charged to stock — try again.");
        }
      } finally {
        setPaying(false);
      }
    },
    [fail, refreshMe],
  );

  const nextCustomer = useCallback(() => {
    setCompleted(null);
    useBill.getState().reset();
  }, []);

  // -- Parking ------------------------------------------------------------
  const park = useCallback(async () => {
    const s = useBill.getState();
    if (s.lines.length === 0) return;
    try {
      await api("/api/held", {
        body: {
          label: s.customer?.name ? `${s.customer.name}` : `Bill at ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`,
          customerId: s.customer?._id ?? null,
          cartId: s.handoff?.cartId ?? null,
          cartTokenId: s.handoff?.cartTokenId ?? null,
          lines: apiLines(s.lines),
          estimatedTotal: bill?.grandTotal ?? 0,
        },
      });
      s.reset();
      void refreshHeld();
      toast.success("Bill parked. Resume it with F7 from any till.");
    } catch (e) {
      fail(e instanceof ApiError ? e.message : "Could not park the bill");
    }
  }, [bill, fail, refreshHeld]);

  const resume = useCallback(
    async (id: string) => {
      if (useBill.getState().lines.length > 0) return fail("Finish or park the current bill first.");
      try {
        const r = await api<{ held: { lines: Array<{ productId: string; quantity: number; capturedVia: BillLine["capturedVia"]; lineDiscount?: number; discountReason?: string }>; cartId?: string | null; cartTokenId?: string | null }; cards: ProductCard[]; customer: TillCustomer | null }>(`/api/held/${id}`, { body: {} });
        const cards = new Map(r.cards.map((c) => [c.id, c]));
        const lines: BillLine[] = r.held.lines.flatMap((l) => {
          const card = cards.get(l.productId);
          return card ? [{ key: Math.random().toString(36).slice(2, 10), card, quantity: l.quantity, capturedVia: l.capturedVia, lineDiscount: l.lineDiscount ?? 0, discountReason: l.discountReason, addedAt: Date.now() }] : [];
        });
        useBill.getState().restore({ lines, customer: r.customer, handoff: r.held.cartId && r.held.cartTokenId ? { cartId: r.held.cartId, cartTokenId: r.held.cartTokenId } : null });
        setDialog("none");
        void refreshHeld();
        beepOk();
      } catch (e) {
        fail(e instanceof ApiError ? e.message : "Could not resume");
      }
    },
    [fail, refreshHeld],
  );

  // -- Void -----------------------------------------------------------------
  const requestVoid = useCallback(
    (id: string, billNumber: string) => {
      setApproval({
        reasons: [`Void bill ${billNumber}. Stock and loyalty points will be reversed.`],
        run: async (creds) => {
          try {
            await api(`/api/sales/${id}/void`, { body: { reason: "Voided at till", approval: creds } });
            toast.success(`${billNumber} voided`);
            setDialog("none");
            setApproval(null);
            void refreshMe();
          } catch (e) {
            fail(e instanceof ApiError ? e.message : "Void failed");
          }
        },
      });
      setDialog("approval");
    },
    [fail, refreshMe],
  );

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { body: {} }).catch(() => undefined);
    router.replace("/login");
  }, [router]);

  // -- Keyboard map ---------------------------------------------------------
  const scanEmpty = () => !scanRef.current?.value;
  useHotkeys(
    {
      F1: () => setDialog("shortcuts"),
      F2: () => { setLookupQuery(""); setDialog("lookup"); },
      F3: () => setDialog("camera"),
      F4: () => setDialog("customer"),
      F6: () => void park(),
      F7: () => setDialog("held"),
      F8: () => state.lines.length && setDialog("discount-bill"),
      F9: () => setDialog("recent"),
      F10: () => setDialog("shift"),
      F12: () => state.lines.length && setDialog("payment"),
      "ctrl+Enter": () => state.lines.length && setDialog("payment"),
      "+": () => scanEmpty() && state.bumpLast(1),
      "-": () => scanEmpty() && state.bumpLast(-1),
      Delete: () => scanEmpty() && state.removeLast(),
    },
    dialog === "none" && !completed,
  );

  const discountLine = state.lines.find((l) => l.key === discountKey);

  return (
    <TooltipProvider>
      <div className="grain flex h-dvh flex-col overflow-hidden">
        <TopBar me={me} live={live} heldCount={held?.held.length ?? 0} onHeld={() => setDialog("held")} onRecent={() => setDialog("recent")} onShift={() => setDialog("shift")} onLogout={logout} />
        <div className="flex min-h-0 flex-1">
          <main className="flex min-w-0 flex-1 flex-col" onClick={(e) => e.target === e.currentTarget && scanRef.current?.focus()}>
            <div className="p-4 pb-3">
              <ScanBar ref={scanRef} busy={busy} onSubmit={handleCode} onCamera={() => setDialog("camera")} onLookup={() => { setLookupQuery(""); setDialog("lookup"); }} shakeKey={shake} />
            </div>
            <BillLines bill={bill} onDiscount={(k) => { setDiscountKey(k); setDialog("discount-line"); }} />
          </main>
          <TotalsPanel
            bill={bill}
            quote={quote}
            syncing={syncing}
            paying={paying}
            onPay={() => setDialog("payment")}
            onCustomer={() => setDialog("customer")}
            onHold={() => void park()}
            onBillDiscount={() => setDialog("discount-bill")}
          />
        </div>
      </div>

      <LookupDialog open={dialog === "lookup"} initialQuery={lookupQuery} onClose={closeDialog} onPick={(card) => { state.add(card, "lookup"); beepOk(); closeDialog(); }} />
      <RequestProductDialog gtin={requestGtin} onClose={closeRequest} />
      <CameraDialog open={dialog === "camera"} onClose={closeDialog} onResult={(text) => { closeDialog(); void handleCode(text); }} />
      <CustomerDialog open={dialog === "customer"} onClose={closeDialog} onAttach={(c) => { state.setCustomer(c); closeDialog(); }} />
      <HeldDialog open={dialog === "held"} onClose={closeDialog} onResume={resume} />
      <RecentDialog open={dialog === "recent"} onClose={closeDialog} onVoid={requestVoid} />
      <ShiftDialog open={dialog === "shift"} me={me} onClose={closeDialog} onClosed={() => void logout()} />
      <ShortcutsDialog open={dialog === "shortcuts"} onClose={closeDialog} />
      <DiscountDialog
        open={dialog === "discount-line" && Boolean(discountLine)}
        title={discountLine ? `Discount · ${discountLine.card.name}` : "Discount"}
        base={discountLine ? discountLine.card.price * discountLine.quantity : 0}
        current={discountLine?.lineDiscount ?? 0}
        onClose={closeDialog}
        onApply={(amount, reason) => { if (discountKey) state.setLineDiscount(discountKey, amount, reason); closeDialog(); }}
      />
      <DiscountDialog
        open={dialog === "discount-bill"}
        title="Bill discount"
        base={bill?.grossSubtotal ?? 0}
        current={state.billDiscount}
        onClose={closeDialog}
        onApply={(amount, reason) => { state.setBillDiscount(amount, reason); closeDialog(); }}
      />
      <PaymentDialog
        open={dialog === "payment"}
        total={bill?.grandTotal ?? 0}
        loyalty={quote?.loyalty ?? null}
        upi={me?.upi ?? { vpa: "aislemart@upi", name: "Aisle Mart" }}
        reference={state.requestId.slice(-10).toUpperCase()}
        busy={paying}
        onClose={closeDialog}
        onComplete={(t, p) => void submitSale(t, p)}
      />
      <ApprovalDialog
        open={dialog === "approval"}
        reasons={approval?.reasons ?? []}
        onCancel={() => { setApproval(null); setDialog("none"); }}
        onApprove={(creds) => void approval?.run(creds)}
      />
      <AnimatePresence>{completed && <SuccessOverlay sale={completed} onNext={nextCustomer} />}</AnimatePresence>
    </TooltipProvider>
  );
}
