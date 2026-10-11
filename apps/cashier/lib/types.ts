import type { ProductCard, QuoteResult, HandoffResult } from "@aisle/db";
import type { Sale, LoyaltyTier, Paise } from "@aisle/core";

export type { ProductCard, QuoteResult, HandoffResult, Sale };

export interface TillCustomer {
  _id: string;
  name: string | null;
  phone: string;
  loyaltyTier: LoyaltyTier;
  loyaltyPoints: number;
}

export interface MeResponse {
  user: { _id: string; name: string; employeeCode: string; roles: string[] };
  store: { _id: string; code: string; name: string; gstin: string; address: { line1: string; city: string; state: string; pincode: string } };
  shift: null | {
    shift: { _id: string; registerId: string; openedAt: string; openingFloat: number; expectedCash: number; salesCount: number; salesTotal: number; voidCount: number };
    itemsSold: number;
    qrBills: number;
    averageCheckoutSeconds: number | null;
    averageBill: Paise;
  };
  register: { _id: string; code: string; name: string } | null;
  upi: { vpa: string; name: string };
}
