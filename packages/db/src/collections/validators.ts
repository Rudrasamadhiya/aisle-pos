/**
 * Collection validators — the database-enforced schema
 * =====================================================
 *
 * "MongoDB is schemaless" is a statement about what Mongo *allows*, not about
 * what a production system should *do*. Every collection here carries a
 * `$jsonSchema` validator with `validationLevel: "strict"` and
 * `validationAction: "error"`, so a malformed write is rejected by the server
 * itself — the same guarantee as a `CHECK` / `NOT NULL` constraint in SQL,
 * and one that holds even for a script that bypasses the application.
 *
 * Relational concept  ->  how it is enforced here
 * -------------------------------------------------------------
 * NOT NULL            ->  `required: [...]`
 * column types        ->  `bsonType`
 * CHECK (x >= 0)      ->  `minimum: 0`
 * ENUM / CHECK IN     ->  `enum: [...]`
 * VARCHAR(n)          ->  `maxLength`
 * pattern CHECK       ->  `pattern` (GSTIN, GTIN, phone, codes)
 * UNIQUE              ->  unique indexes (see ../indexes)
 * FOREIGN KEY         ->  enforced in the service layer inside transactions;
 *                         Mongo has no FK constraint, so referential integrity
 *                         is a deliberate application responsibility and every
 *                         cross-collection write happens in one transaction.
 *
 * Money: integers in paise. The Node driver encodes a JS integer as BSON
 * `int` when it fits in 32 bits and as `double` above that, so the schema
 * accepts int/long/double and pins integrality with `multipleOf: 1`. A value
 * like 33.5 paise is rejected by the server.
 */

type Schema = Record<string, unknown>;

// -- Builders, so 30 schemas stay readable --------------------------------
const str = (extra: Schema = {}): Schema => ({ bsonType: "string", ...extra });
const nstr = (extra: Schema = {}): Schema => ({ bsonType: ["string", "null"], ...extra });
const id = (): Schema => str({ minLength: 1, maxLength: 64 });
const nid = (): Schema => nstr({ maxLength: 64 });
const date = (): Schema => ({ bsonType: "date" });
const ndate = (): Schema => ({ bsonType: ["date", "null"] });
const bool = (): Schema => ({ bsonType: "bool" });
const int = (extra: Schema = {}): Schema => ({ bsonType: ["int", "long"], ...extra });
const number = (extra: Schema = {}): Schema => ({ bsonType: ["int", "long", "double", "decimal"], ...extra });
/** Integer paise, non-negative unless `signed`. */
const money = (signed = false): Schema => ({
  bsonType: ["int", "long", "double"],
  multipleOf: 1,
  ...(signed ? {} : { minimum: 0 }),
});
const enumOf = (values: readonly string[]): Schema => ({ bsonType: "string", enum: [...values] });
const arr = (items: Schema, extra: Schema = {}): Schema => ({ bsonType: "array", items, ...extra });
// MongoDB rejects `required: []`, so the key is omitted when nothing is required.
const req = (required: string[]) => (required.length ? { required } : {});
const obj = (properties: Record<string, Schema>, required: string[] = [], extra: Schema = {}): Schema => ({
  bsonType: "object",
  ...req(required),
  properties,
  ...extra,
});
const nobj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({
  bsonType: ["object", "null"],
  ...req(required),
  properties,
});

const base = { _id: id(), createdAt: date(), updatedAt: date() };
const archivable = { archivedAt: ndate(), archivedBy: nid() };

const GTIN = "^[0-9]{8}$|^[0-9]{12,14}$";
const GSTIN = "^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$";
const E164 = "^\\+[1-9][0-9]{7,14}$";
const GST_SLABS = ["EXEMPT", "GST_0", "GST_5", "GST_12", "GST_18", "GST_28"] as const;
const UOM = ["piece", "kg", "g", "litre", "ml", "pack", "dozen", "metre"] as const;
const ROLES = ["owner", "admin", "manager", "cashier", "stock_clerk", "auditor"] as const;
const TIERS = ["bronze", "silver", "gold", "platinum"] as const;
const PAYMENT_METHODS = ["cash", "upi", "card", "wallet", "loyalty_points", "store_credit"] as const;

const wrap = (schema: Schema) => ({ $jsonSchema: schema });

// ---------------------------------------------------------------------------

export const validators: Record<string, { $jsonSchema: Schema }> = {
  stores: wrap(
    obj(
      {
        ...base,
        ...archivable,
        code: str({ pattern: "^[A-Z]{3}-[0-9]{2}$" }),
        name: str({ minLength: 2, maxLength: 120 }),
        address: obj(
          {
            line1: str({ minLength: 1 }),
            line2: str(),
            city: str({ minLength: 1 }),
            state: str({ minLength: 1 }),
            stateCode: str({ pattern: "^[0-9]{2}$" }),
            pincode: str({ pattern: "^[1-9][0-9]{5}$" }),
            country: str(),
          },
          ["line1", "city", "state", "stateCode", "pincode", "country"],
        ),
        gstin: str({ pattern: GSTIN }),
        phone: str(),
        timezone: str(),
        location: obj(
          { type: enumOf(["Point"]), coordinates: arr(number(), { minItems: 2, maxItems: 2 }) },
          ["type", "coordinates"],
        ),
        floorPlan: obj({ widthM: number({ minimum: 1 }), depthM: number({ minimum: 1 }) }, ["widthM", "depthM"]),
        isActive: bool(),
      },
      ["_id", "code", "name", "address", "gstin", "phone", "timezone", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  staff_users: wrap(
    obj(
      {
        ...base,
        ...archivable,
        storeIds: arr(id(), { minItems: 1, uniqueItems: true }),
        employeeCode: str({ pattern: "^EMP-[0-9]{4,6}$" }),
        name: str({ minLength: 2, maxLength: 120 }),
        email: str({ pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" }),
        // Argon2id PHC string. The prefix check stops a plaintext password
        // ever being stored by a buggy code path.
        passwordHash: str({ pattern: "^\\$argon2id\\$" }),
        tillPinHash: nstr({ pattern: "^\\$argon2id\\$" }),
        roles: arr(enumOf(ROLES), { minItems: 1, uniqueItems: true }),
        permissions: arr(str()),
        lastLoginAt: ndate(),
        failedLoginCount: int({ minimum: 0 }),
        lockedUntil: ndate(),
        isActive: bool(),
      },
      ["_id", "storeIds", "employeeCode", "name", "email", "passwordHash", "roles", "failedLoginCount", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  categories: wrap(
    obj(
      {
        ...base,
        ...archivable,
        slug: str({ pattern: "^[a-z0-9-]+$" }),
        name: str({ minLength: 1, maxLength: 80 }),
        parentId: nid(),
        // Materialised path: "/dairy/milk". Must start with a slash.
        path: str({ pattern: "^(/[a-z0-9-]+)+$" }),
        depth: int({ minimum: 0, maximum: 6 }),
        displayOrder: int(),
        isActive: bool(),
      },
      ["_id", "slug", "name", "parentId", "path", "depth", "displayOrder", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  brands: wrap(obj({ ...base, ...archivable, slug: str({ pattern: "^[a-z0-9-]+$" }), name: str({ minLength: 1 }) }, ["_id", "slug", "name", "createdAt", "updatedAt"])),

  suppliers: wrap(
    obj(
      {
        ...base,
        ...archivable,
        code: str({ pattern: "^SUP-[0-9]{3,6}$" }),
        name: str({ minLength: 2 }),
        gstin: str({ pattern: GSTIN }),
        phone: str(),
        leadTimeDays: int({ minimum: 0, maximum: 120 }),
        paymentTermsDays: int({ minimum: 0, maximum: 180 }),
        isActive: bool(),
      },
      ["_id", "code", "name", "phone", "leadTimeDays", "paymentTermsDays", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  products: wrap(
    obj(
      {
        ...base,
        ...archivable,
        gtin: nstr({ pattern: GTIN }),
        sku: str({ pattern: "^AIS-[A-Z]{2,4}-[0-9]{6}$" }),
        altBarcodes: arr(str({ pattern: GTIN }), { uniqueItems: true }),
        name: str({ minLength: 2, maxLength: 200 }),
        shortName: str({ maxLength: 40 }),
        brandId: nid(),
        categoryId: id(),
        unitOfMeasure: enumOf(UOM),
        netQuantity: number({ minimum: 0 }),
        gstSlab: enumOf(GST_SLABS),
        hsnCode: str({ pattern: "^[0-9]{4,8}$" }),
        mrp: money(),
        images: arr(
          obj(
            {
              url: str({ minLength: 1 }),
              // Alt text is NOT optional. Enforced in the database so an
              // unlabelled image cannot reach a screen reader.
              alt: str({ minLength: 2 }),
              isPrimary: bool(),
              source: enumOf(["manual", "open_food_facts", "supplier"]),
            },
            ["url", "alt", "isPrimary", "source"],
          ),
        ),
        nutrition: nobj({
          energyKcal: number({ minimum: 0, maximum: 1000 }),
          proteinG: number({ minimum: 0, maximum: 100 }),
          carbohydrateG: number({ minimum: 0, maximum: 100 }),
          fatG: number({ minimum: 0, maximum: 100 }),
          sodiumMg: number({ minimum: 0, maximum: 40000 }), // pure salt is 39.3% sodium
          nutriScore: enumOf(["a", "b", "c", "d", "e"]),
        }),
        dietaryMark: enumOf(["veg", "non_veg", "vegan", "egg"]),
        isPerishable: bool(),
        shelfLifeDays: int({ minimum: 1, maximum: 3650 }),
        soldByWeight: bool(),
        searchKeywords: arr(str()),
        isActive: bool(),
      },
      ["_id", "sku", "name", "categoryId", "unitOfMeasure", "gstSlab", "mrp", "images", "isPerishable", "soldByWeight", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  product_prices: wrap(
    obj(
      {
        ...base,
        productId: id(),
        storeId: nid(),
        sellingPrice: money(),
        costPrice: money(),
        mrp: money(),
        effectiveFrom: date(),
        effectiveTo: ndate(),
        reason: enumOf(["initial", "revision", "promotion", "clearance", "cost_change", "correction"]),
        changedBy: id(),
      },
      ["_id", "productId", "storeId", "sellingPrice", "mrp", "effectiveFrom", "effectiveTo", "reason", "changedBy", "createdAt", "updatedAt"],
    ),
  ),

  aisles: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        code: str({ pattern: "^[A-Z][0-9]{1,2}$" }),
        name: str({ minLength: 1 }),
        position: obj({ x: number(), y: number(), rotationDeg: number() }, ["x", "y", "rotationDeg"]),
        lengthM: number({ minimum: 0.5, maximum: 100 }),
        sequence: int({ minimum: 0 }),
      },
      ["_id", "storeId", "code", "name", "position", "lengthM", "sequence", "createdAt", "updatedAt"],
    ),
  ),

  shelves: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        aisleId: id(),
        code: str({ pattern: "^[A-Z][0-9]{1,2}-[0-9]{2}-[A-F]$" }),
        bay: int({ minimum: 1, maximum: 99 }),
        level: int({ minimum: 1, maximum: 6 }),
        side: enumOf(["left", "right"]),
      },
      ["_id", "storeId", "aisleId", "code", "bay", "level", "side", "createdAt", "updatedAt"],
    ),
  ),

  planograms: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        productId: id(),
        shelfId: id(),
        facings: int({ minimum: 1, maximum: 50 }),
        isPrimaryLocation: bool(),
        assignedAt: date(),
        assignedBy: id(),
      },
      ["_id", "storeId", "productId", "shelfId", "facings", "isPrimaryLocation", "assignedAt", "assignedBy", "createdAt", "updatedAt"],
    ),
  ),

  inventory: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        productId: id(),
        // THE most important constraint in the system: stock cannot go
        // negative. Two tills selling the last unit at once both pass the
        // application check; this makes the second commit fail instead.
        onHand: number({ minimum: 0 }),
        reserved: number({ minimum: 0 }),
        reorderLevel: number({ minimum: 0 }),
        reorderQuantity: number({ minimum: 0 }),
        safetyStock: number({ minimum: 0 }),
        lastCountedAt: ndate(),
        lastReceivedAt: ndate(),
        lastSoldAt: ndate(),
        avgCostPrice: money(),
      },
      ["_id", "storeId", "productId", "onHand", "reserved", "reorderLevel", "reorderQuantity", "safetyStock", "createdAt", "updatedAt"],
    ),
  ),

  batches: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        productId: id(),
        batchNumber: str({ minLength: 1, maxLength: 40 }),
        expiryDate: ndate(),
        manufacturedDate: ndate(),
        quantityReceived: number({ minimum: 0 }),
        quantityRemaining: number({ minimum: 0 }),
        costPrice: money(),
        mrp: money(),
        receivedAt: date(),
        status: enumOf(["active", "depleted", "expired", "quarantined", "recalled"]),
      },
      ["_id", "storeId", "productId", "batchNumber", "quantityReceived", "quantityRemaining", "costPrice", "mrp", "receivedAt", "status", "createdAt", "updatedAt"],
    ),
  ),

  stock_ledger: wrap(
    obj(
      {
        _id: id(),
        storeId: id(),
        productId: id(),
        batchId: nid(),
        type: enumOf(["receipt", "sale", "sale_return", "wastage", "adjustment", "transfer_in", "transfer_out", "reservation", "release"]),
        quantityDelta: number(),
        balanceAfter: number({ minimum: 0 }),
        unitCost: money(),
        referenceType: enumOf(["sale", "grn", "adjustment", "transfer", "cart", "wastage", "return"]),
        referenceId: id(),
        performedBy: id(),
        occurredAt: date(),
      },
      ["_id", "storeId", "productId", "type", "quantityDelta", "balanceAfter", "referenceType", "referenceId", "performedBy", "occurredAt"],
    ),
  ),

  customers: wrap(
    obj(
      {
        ...base,
        ...archivable,
        phone: str({ pattern: E164 }),
        name: str({ maxLength: 120 }),
        email: str({ pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" }),
        otpHash: nstr(),
        otpExpiresAt: ndate(),
        otpAttempts: int({ minimum: 0 }),
        loyaltyTier: enumOf(TIERS),
        loyaltyPoints: int({ minimum: 0 }),
        lifetimeSpend: money(),
        visitCount: int({ minimum: 0 }),
        homeStoreId: nid(),
        consent: obj({ marketing: bool(), personalisation: bool(), updatedAt: date() }, ["marketing", "personalisation", "updatedAt"]),
      },
      ["_id", "phone", "otpAttempts", "loyaltyTier", "loyaltyPoints", "lifetimeSpend", "visitCount", "consent", "createdAt", "updatedAt"],
    ),
  ),

  carts: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        customerId: nid(),
        deviceId: str({ minLength: 8, maxLength: 80 }),
        status: enumOf(["active", "handed_off", "checked_out", "abandoned", "expired"]),
        lines: arr(
          obj(
            {
              productId: id(),
              nameSnapshot: str(),
              quantity: number({ minimum: 0, exclusiveMinimum: true, maximum: 999 }),
              unitPriceSnapshot: money(),
              addedAt: date(),
              addedVia: enumOf(["search", "scan", "reorder", "recommendation", "manual"]),
            },
            ["productId", "nameSnapshot", "quantity", "unitPriceSnapshot", "addedAt", "addedVia"],
          ),
          { maxItems: 200 },
        ),
        subtotal: money(),
        estimatedTax: money(),
        estimatedTotal: money(),
        itemCount: int({ minimum: 0 }),
        handedOffAt: ndate(),
        saleId: nid(),
        expiresAt: date(),
        lastActivityAt: date(),
      },
      ["_id", "storeId", "customerId", "deviceId", "status", "lines", "subtotal", "estimatedTax", "estimatedTotal", "itemCount", "expiresAt", "lastActivityAt", "createdAt", "updatedAt"],
    ),
  ),

  cart_tokens: wrap(
    obj(
      {
        _id: id(),
        cartId: id(),
        storeId: id(),
        signature: str({ minLength: 20 }),
        redeemedAt: ndate(),
        redeemedByRegisterId: nid(),
        createdAt: date(),
        expiresAt: date(),
      },
      ["_id", "cartId", "storeId", "signature", "createdAt", "expiresAt"],
    ),
  ),

  sales: wrap(
    obj(
      {
        ...base,
        billNumber: str({ pattern: "^[A-Z]{3}-[0-9]{2}/[0-9]{4}/[0-9]{6,}$" }),
        storeId: id(),
        registerId: id(),
        shiftId: id(),
        cashierId: id(),
        customerId: nid(),
        cartId: nid(),
        status: enumOf(["draft", "held", "completed", "voided", "partially_refunded", "refunded"]),
        items: arr(
          obj(
            {
              lineNo: int({ minimum: 1 }),
              productId: id(),
              gtin: nstr(),
              sku: str(),
              name: str({ minLength: 1 }),
              categoryId: str(),
              quantity: number({ minimum: 0, exclusiveMinimum: true }),
              unitOfMeasure: enumOf(UOM),
              unitPrice: money(),
              mrp: money(),
              discount: money(),
              taxableValue: money(),
              gstSlab: enumOf(GST_SLABS),
              gstRate: number({ minimum: 0, maximum: 28 }),
              cgst: money(),
              sgst: money(),
              igst: money(),
              lineTotal: money(),
              capturedVia: enumOf(["qr_handoff", "scan", "manual", "lookup"]),
              voided: bool(),
            },
            ["lineNo", "productId", "sku", "name", "quantity", "unitPrice", "mrp", "discount", "taxableValue", "gstSlab", "gstRate", "cgst", "sgst", "igst", "lineTotal", "capturedVia", "voided"],
          ),
          { maxItems: 500 },
        ),
        grossSubtotal: money(),
        itemDiscountTotal: money(),
        billDiscountTotal: money(),
        taxableTotal: money(),
        cgstTotal: money(),
        sgstTotal: money(),
        igstTotal: money(),
        taxTotal: money(),
        roundOff: money(true),
        grandTotal: money(),
        payments: arr(
          obj(
            {
              method: enumOf(PAYMENT_METHODS),
              amount: money(),
              tendered: money(),
              change: money(),
              // Only the last four digits may ever be stored (PCI-DSS).
              cardLast4: str({ pattern: "^[0-9]{4}$" }),
              status: enumOf(["pending", "authorised", "captured", "failed", "refunded"]),
              processedAt: date(),
            },
            ["method", "amount", "status", "processedAt"],
          ),
        ),
        amountPaid: money(),
        amountDue: money(true),
        completedAt: ndate(),
        checkoutDurationSeconds: number({ minimum: 0 }),
      },
      ["_id", "billNumber", "storeId", "registerId", "shiftId", "cashierId", "status", "items", "grossSubtotal", "taxableTotal", "taxTotal", "roundOff", "grandTotal", "payments", "amountPaid", "amountDue", "createdAt", "updatedAt"],
    ),
  ),

  sale_returns: wrap(
    obj(
      {
        ...base,
        returnNumber: str(),
        saleId: id(),
        billNumber: str(),
        storeId: id(),
        processedBy: id(),
        lines: arr(
          obj(
            {
              saleLineNo: int({ minimum: 1 }),
              productId: id(),
              quantity: number({ minimum: 0, exclusiveMinimum: true }),
              refundAmount: money(),
              reason: enumOf(["damaged", "expired", "wrong_item", "customer_changed_mind", "quality", "other"]),
              restock: bool(),
            },
            ["saleLineNo", "productId", "quantity", "refundAmount", "reason", "restock"],
          ),
          { minItems: 1 },
        ),
        refundTotal: money(),
        refundMethod: enumOf(PAYMENT_METHODS),
        status: enumOf(["pending", "approved", "completed", "rejected"]),
      },
      ["_id", "returnNumber", "saleId", "storeId", "processedBy", "lines", "refundTotal", "refundMethod", "status", "createdAt", "updatedAt"],
    ),
  ),

  registers: wrap(
    obj(
      { ...base, storeId: id(), code: str({ pattern: "^TILL-[0-9]{1,3}$" }), name: str(), isActive: bool(), currentShiftId: nid() },
      ["_id", "storeId", "code", "name", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  shifts: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        registerId: id(),
        cashierId: id(),
        openedAt: date(),
        closedAt: ndate(),
        openingFloat: money(),
        cashIn: money(),
        cashOut: money(),
        expectedCash: money(true),
        declaredCash: { bsonType: ["int", "long", "double", "null"] },
        variance: { bsonType: ["int", "long", "double", "null"] },
        salesCount: int({ minimum: 0 }),
        salesTotal: money(),
        voidCount: int({ minimum: 0 }),
        returnCount: int({ minimum: 0 }),
        status: enumOf(["open", "closed", "reconciled"]),
      },
      ["_id", "storeId", "registerId", "cashierId", "openedAt", "openingFloat", "cashIn", "cashOut", "expectedCash", "salesCount", "salesTotal", "voidCount", "returnCount", "status", "createdAt", "updatedAt"],
    ),
  ),

  promotions: wrap(
    obj(
      {
        ...base,
        ...archivable,
        code: str({ pattern: "^[A-Z0-9_-]{3,24}$" }),
        name: str({ minLength: 2 }),
        kind: enumOf(["percentage_off", "flat_off", "buy_x_get_y", "bundle_price", "threshold_discount"]),
        storeIds: { bsonType: ["array", "null"], items: id() },
        scope: obj({}),
        benefit: obj({
          percentOff: number({ minimum: 0, exclusiveMinimum: true, maximum: 100 }),
          flatOff: money(),
          buyQuantity: int({ minimum: 1 }),
          getQuantity: int({ minimum: 1 }),
          bundlePrice: money(),
          maxDiscount: money(),
        }),
        stackable: bool(),
        priority: int(),
        validFrom: date(),
        validTo: date(),
        usageCount: int({ minimum: 0 }),
        isActive: bool(),
      },
      ["_id", "code", "name", "kind", "scope", "benefit", "stackable", "priority", "validFrom", "validTo", "usageCount", "isActive", "createdAt", "updatedAt"],
    ),
  ),

  loyalty_ledger: wrap(
    obj(
      {
        _id: id(),
        customerId: id(),
        storeId: id(),
        type: enumOf(["earn", "redeem", "expire", "adjust", "reversal"]),
        points: int(),
        balanceAfter: int({ minimum: 0 }),
        saleId: nid(),
        occurredAt: date(),
      },
      ["_id", "customerId", "storeId", "type", "points", "balanceAfter", "occurredAt"],
    ),
  ),

  goods_receipts: wrap(
    obj(
      {
        ...base,
        grnNumber: str(),
        storeId: id(),
        supplierId: id(),
        lines: arr(
          obj(
            {
              productId: id(),
              batchNumber: str({ minLength: 1 }),
              expiryDate: ndate(),
              quantity: number({ minimum: 0, exclusiveMinimum: true }),
              unitCost: money(),
              mrp: money(),
              lineTotal: money(),
            },
            ["productId", "batchNumber", "quantity", "unitCost", "mrp", "lineTotal"],
          ),
          { minItems: 1 },
        ),
        total: money(),
        receivedBy: id(),
        receivedAt: date(),
        status: enumOf(["draft", "posted", "cancelled"]),
      },
      ["_id", "grnNumber", "storeId", "supplierId", "lines", "total", "receivedBy", "receivedAt", "status", "createdAt", "updatedAt"],
    ),
  ),

  purchase_orders: wrap(
    obj(
      {
        ...base,
        poNumber: str(),
        storeId: id(),
        supplierId: id(),
        status: enumOf(["draft", "sent", "partially_received", "received", "cancelled"]),
        lines: arr(obj({ productId: id(), quantityOrdered: number({ minimum: 0, exclusiveMinimum: true }), quantityReceived: number({ minimum: 0 }), unitCost: money(), lineTotal: money() }, ["productId", "quantityOrdered", "quantityReceived", "unitCost", "lineTotal"])),
        total: money(),
        createdBy: id(),
      },
      ["_id", "poNumber", "storeId", "supplierId", "status", "lines", "total", "createdBy", "createdAt", "updatedAt"],
    ),
  ),

  stock_counts: wrap(
    obj(
      { ...base, countNumber: str(), storeId: id(), kind: enumOf(["full", "cycle", "spot"]), status: enumOf(["in_progress", "pending_approval", "approved", "cancelled"]), startedAt: date() },
      ["_id", "countNumber", "storeId", "kind", "status", "startedAt", "createdAt", "updatedAt"],
    ),
  ),

  enrichment_cache: wrap(
    obj(
      { _id: str({ pattern: "^[0-9]{8,14}$" }), status: enumOf(["found", "not_found", "error"]), source: str(), fetchedAt: date(), expiresAt: date() },
      ["_id", "status", "source", "fetchedAt", "expiresAt"],
    ),
  ),

  search_query_log: wrap(
    obj(
      { _id: id(), storeId: id(), deviceId: str(), query: str({ maxLength: 200 }), normalizedQuery: str({ maxLength: 200 }), resultCount: int({ minimum: 0 }), addedToCart: bool(), searchedAt: date() },
      ["_id", "storeId", "deviceId", "query", "normalizedQuery", "resultCount", "addedToCart", "searchedAt"],
    ),
  ),

  audit_log: wrap(
    obj(
      { _id: id(), actorId: id(), actorRole: str(), action: str({ pattern: "^[a-z_]+(\\.[a-z_]+)+$" }), entityType: str(), entityId: str(), occurredAt: date() },
      ["_id", "actorId", "actorRole", "action", "entityType", "entityId", "occurredAt"],
    ),
  ),

  daily_sales_rollup: wrap(
    obj(
      { _id: str({ pattern: "^.+:[0-9]{4}-[0-9]{2}-[0-9]{2}$" }), storeId: id(), date: str({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }), billCount: int({ minimum: 0 }), netSales: money(true), computedAt: date() },
      ["_id", "storeId", "date", "billCount", "netSales", "computedAt"],
    ),
  ),

  // Sessions for staff and shoppers; a TTL index expires them server-side.
  sessions: wrap(
    obj(
      { _id: id(), subjectId: id(), subjectType: enumOf(["staff", "customer"]), createdAt: date(), expiresAt: date(), revokedAt: ndate() },
      ["_id", "subjectId", "subjectType", "createdAt", "expiresAt"],
    ),
  ),

  product_requests: wrap(
    obj(
      {
        ...base,
        storeId: id(),
        gtin: str({ pattern: GTIN }),
        status: enumOf(["pending", "approved", "rejected"]),
        submittedBy: id(),
        submittedByName: str({ minLength: 1 }),
        submittedByRole: enumOf(ROLES),
        source: enumOf(["open_food_facts", "manual"]),
        draft: obj(
          {
            name: str({ minLength: 2, maxLength: 200 }),
            mrp: { bsonType: ["int", "long", "double", "null"], minimum: 0, multipleOf: 1 },
            sellingPrice: { bsonType: ["int", "long", "double", "null"], minimum: 0, multipleOf: 1 },
          },
          ["name"],
        ),
        reviewedBy: nid(),
        reviewedAt: ndate(),
        productId: nid(),
      },
      ["_id", "storeId", "gtin", "status", "submittedBy", "submittedByName", "submittedByRole", "source", "draft", "createdAt", "updatedAt"],
    ),
  ),

  // A parked bill: customer stepped away to fetch one more item. Not a sale —
  // it consumes no bill number and moves no stock until it is completed.
  held_bills: wrap(
    obj(
      {
        _id: id(),
        storeId: id(),
        registerId: id(),
        cashierId: id(),
        label: str({ maxLength: 60 }),
        customerId: nid(),
        lines: arr(
          obj({ productId: id(), quantity: number({ minimum: 0, exclusiveMinimum: true }), capturedVia: str() }, ["productId", "quantity", "capturedVia"]),
          { minItems: 1, maxItems: 500 },
        ),
        itemCount: int({ minimum: 1 }),
        estimatedTotal: money(),
        createdAt: date(),
        expiresAt: date(),
      },
      ["_id", "storeId", "registerId", "cashierId", "label", "lines", "itemCount", "estimatedTotal", "createdAt", "expiresAt"],
    ),
  ),

  counters: wrap(obj({ _id: str(), value: int({ minimum: 0 }), updatedAt: date() }, ["_id", "value"])),

  rate_limits: wrap(obj({ _id: str(), count: int({ minimum: 0 }), expiresAt: date() }, ["_id", "count", "expiresAt"])),
};
