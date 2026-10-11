/**
 * UPI payment intent.
 *
 * The till shows this as a QR; any UPI app (GPay, PhonePe, Paytm, BHIM) reads
 * it and pre-fills payee, amount and note. Format per NPCI's UPI linking spec:
 *   upi://pay?pa=<vpa>&pn=<name>&am=<amount>&cu=INR&tn=<note>&tr=<ref>
 * `tr` carries the bill number so the settlement file reconciles to a sale.
 */
import type { Paise } from "./money/index";

export function buildUpiIntent(opts: {
  payeeVpa: string;
  payeeName: string;
  amount: Paise;
  transactionRef: string;
  note?: string;
}): string {
  const params = new URLSearchParams({
    pa: opts.payeeVpa,
    pn: opts.payeeName,
    am: (opts.amount / 100).toFixed(2),
    cu: "INR",
    tr: opts.transactionRef,
    tn: opts.note ?? `Bill ${opts.transactionRef}`,
  });
  return `upi://pay?${params.toString()}`;
}
