import { notFound, redirect } from "next/navigation";
import { getSaleForReceipt } from "@aisle/db";
import { summariseGst, type GstSlab, type Paise } from "@aisle/core";
import { pageContext } from "@/lib/server";
import { PrintOnLoad } from "./print-on-load";
import { ReceiptQr } from "./receipt-qr";

export const dynamic = "force-dynamic";
export const metadata = { title: "Receipt" };

const inr = (p: number) => (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * GST tax invoice formatted for an 80 mm thermal roll (~42 characters).
 * Contains what an Indian retail invoice must show: GSTIN, invoice number and
 * date, HSN, slab-wise CGST/SGST summary, round-off and payment details.
 */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await pageContext();
  if (!ctx) redirect("/login");
  const { id } = await params;
  const data = await getSaleForReceipt(decodeURIComponent(id)).catch(() => null);
  if (!data || data.sale.storeId !== ctx.store._id || !data.store) notFound();
  const { sale, store, cashierName, registerCode, customer } = data;

  const gst = summariseGst(sale.items.map((i) => ({ gstSlab: i.gstSlab as GstSlab, taxableValue: i.taxableValue as Paise, cgst: i.cgst as Paise, sgst: i.sgst as Paise, igst: i.igst as Paise })));
  const savings = sale.items.reduce((s, i) => s + Math.max(0, i.mrp * i.quantity - i.lineTotal), 0);
  const when = new Date(sale.completedAt ?? sale.createdAt);

  return (
    <div className="min-h-dvh bg-neutral-200 py-6 print:bg-white print:py-0">
      <PrintOnLoad />
      <article className="mx-auto w-[80mm] bg-white px-[4mm] py-[5mm] font-mono text-[11px] leading-snug text-black shadow-xl print:shadow-none">
        <header className="text-center">
          <p className="text-[15px] font-bold tracking-tight">{store.name}</p>
          <p>{store.address.line1}{store.address.line2 ? `, ${store.address.line2}` : ""}</p>
          <p>{store.address.city} {store.address.pincode} · {store.phone}</p>
          <p className="mt-1 font-bold">GSTIN {store.gstin}</p>
          <p className="mt-2 border-y border-dashed border-black py-1 text-[12px] font-bold">{sale.status === "voided" ? "VOID — " : ""}TAX INVOICE</p>
        </header>

        <dl className="mt-2 grid grid-cols-2 gap-x-2">
          <dt>Bill</dt><dd className="text-right font-bold">{sale.billNumber}</dd>
          <dt>Date</dt><dd className="text-right">{when.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</dd>
          <dt>Till / Cashier</dt><dd className="text-right">{registerCode} · {cashierName.split(" ")[0]}</dd>
          {customer && (<><dt>Member</dt><dd className="text-right">{customer.name ?? ""} {customer.phoneMasked}</dd></>)}
        </dl>

        <table className="mt-2 w-full border-t border-dashed border-black">
          <thead>
            <tr className="border-b border-dashed border-black">
              <th className="py-1 text-left font-bold">Item</th>
              <th className="text-right font-bold">Qty</th>
              <th className="text-right font-bold">Rate</th>
              <th className="text-right font-bold">Amt</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.filter((i) => !i.voided).map((i) => (
              <tr key={i.lineNo} className="align-top">
                <td className="py-0.5 pr-1">
                  {i.name}
                  <div className="text-[9px] text-neutral-600">HSN {i.hsnCode ?? "—"} · GST {i.gstRate}%{i.discount > 0 ? ` · disc -${inr(i.discount)}` : ""}</div>
                </td>
                <td className="text-right">{i.quantity}</td>
                <td className="text-right">{inr(i.unitPrice)}</td>
                <td className="text-right">{inr(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-1 grid grid-cols-2 gap-x-2 border-t border-dashed border-black pt-1">
          <dt>Gross</dt><dd className="text-right">{inr(sale.grossSubtotal)}</dd>
          {sale.itemDiscountTotal + sale.billDiscountTotal > 0 && (<><dt>Discounts</dt><dd className="text-right">-{inr(sale.itemDiscountTotal + sale.billDiscountTotal)}</dd></>)}
          {sale.roundOff !== 0 && (<><dt>Round off</dt><dd className="text-right">{sale.roundOff > 0 ? "+" : "-"}{inr(Math.abs(sale.roundOff))}</dd></>)}
          <dt className="mt-1 text-[14px] font-bold">TOTAL ₹</dt><dd className="mt-1 text-right text-[14px] font-bold">{inr(sale.grandTotal)}</dd>
        </dl>

        <table className="mt-2 w-full border-t border-dashed border-black text-[10px]">
          <thead>
            <tr><th className="pt-1 text-left">GST</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th></tr>
          </thead>
          <tbody>
            {gst.map((g) => (
              <tr key={g.slab}><td>{g.label}</td><td className="text-right">{inr(g.taxableValue)}</td><td className="text-right">{inr(g.cgst)}</td><td className="text-right">{inr(g.sgst)}</td></tr>
            ))}
            <tr className="font-bold"><td>Total</td><td className="text-right">{inr(sale.taxableTotal)}</td><td className="text-right">{inr(sale.cgstTotal)}</td><td className="text-right">{inr(sale.sgstTotal)}</td></tr>
          </tbody>
        </table>

        <dl className="mt-2 grid grid-cols-2 gap-x-2 border-t border-dashed border-black pt-1">
          {sale.payments.map((p, idx) => (
            <div key={idx} className="contents">
              <dt className="uppercase">{p.method.replace("_", " ")}{p.cardLast4 ? ` ••${p.cardLast4}` : ""}</dt>
              <dd className="text-right">{inr(p.amount)}</dd>
              {p.tendered !== undefined && p.tendered > p.amount && (<><dt>Cash given / change</dt><dd className="text-right">{inr(p.tendered)} / {inr(p.change ?? 0)}</dd></>)}
            </div>
          ))}
        </dl>

        {savings > 0 && <p className="mt-2 border-y border-dashed border-black py-1 text-center font-bold">You saved ₹{inr(savings)} on MRP today</p>}
        {sale.loyalty && (
          <p className="mt-1 text-center">Points earned {sale.loyalty.pointsEarned}{sale.loyalty.pointsRedeemed ? ` · redeemed ${sale.loyalty.pointsRedeemed}` : ""}{customer ? ` · balance ${customer.loyaltyPoints}` : ""}</p>
        )}

        <div className="mt-3 flex flex-col items-center gap-1">
          <ReceiptQr value={sale.billNumber} />
          <p className="text-[9px]">Scan for returns · keep this receipt</p>
        </div>
        <p className="mt-2 text-center">Thank you for shopping at Aisle!</p>
        <p className="text-center text-[9px] text-neutral-600">Prices inclusive of GST. Goods once sold can be returned within 7 days with this bill.</p>
      </article>
    </div>
  );
}
