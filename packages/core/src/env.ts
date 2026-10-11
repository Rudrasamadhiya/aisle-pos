/**
 * Environment contract.
 *
 * Validated once at startup with zod, so a missing or malformed secret fails
 * loudly at boot rather than as a confusing error on the first checkout.
 */
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/?directConnection=true"),
  MONGODB_DB: z.string().min(1).default("aisle"),
  REDIS_URL: z.string().optional(),

  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  CART_TOKEN_SECRET: z.string().min(32, "CART_TOKEN_SECRET must be at least 32 characters"),
  CART_TOKEN_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

  DEFAULT_STORE_CODE: z.string().default("BLR-01"),
  CURRENCY: z.literal("INR").default("INR"),
  LOCALE: z.string().default("en-IN"),

  OPEN_FOOD_FACTS_BASE: z.string().url().default("https://world.openfoodfacts.org"),
  OPEN_FOOD_FACTS_USER_AGENT: z.string().default("AislePOS/1.0"),
  ENRICHMENT_CACHE_TTL_HOURS: z.coerce.number().int().positive().default(720),

  PAYMENT_PROVIDER: z.enum(["simulated", "razorpay"]).default("simulated"),
  UPI_PAYEE_VPA: z.string().default("aislemart@upi"),
  UPI_PAYEE_NAME: z.string().default("Aisle Mart"),

  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill it in.`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests. */
export const resetEnvCache = () => {
  cached = null;
};
