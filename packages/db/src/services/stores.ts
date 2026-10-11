import type { Aisle, Shelf, Store } from "@aisle/core";
import { col } from "../client";
import { notFound } from "../errors";

type G = typeof globalThis & { __aisleStoreCache?: Map<string, { store: Store; at: number }> };
const g = globalThis as G;
const cache = (g.__aisleStoreCache ??= new Map());
const TTL_MS = 60_000;

/** Store lookup with a short in-process cache: it is read on every request and changes rarely. */
export async function getStoreByCode(code: string): Promise<Store> {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.store;
  const stores = await col<Store>("stores");
  const store = await stores.findOne({ code, isActive: true });
  if (!store) throw notFound(`Store ${code}`);
  cache.set(code, { store, at: Date.now() });
  return store;
}

export const getDefaultStore = () => getStoreByCode(process.env.DEFAULT_STORE_CODE ?? "BLR-01");

export async function listStores(): Promise<Store[]> {
  const stores = await col<Store>("stores");
  return stores.find({ isActive: true }).sort({ code: 1 }).toArray();
}

/** Aisles and shelves for the 2D wayfinding map and the 3D floor view. */
export async function floorPlan(storeId: string) {
  const [aisles, shelves, stores] = await Promise.all([col<Aisle>("aisles"), col<Shelf>("shelves"), col<Store>("stores")]);
  const [store, aisleRows, shelfRows] = await Promise.all([
    stores.findOne({ _id: storeId }, { projection: { floorPlan: 1, name: 1 } }),
    aisles.find({ storeId }).sort({ sequence: 1 }).toArray(),
    shelves.find({ storeId }).toArray(),
  ]);
  return {
    width: store?.floorPlan?.widthM ?? 30,
    depth: store?.floorPlan?.depthM ?? 20,
    aisles: aisleRows.map((a) => ({
      id: a._id,
      code: a.code,
      name: a.name,
      position: a.position,
      lengthM: a.lengthM,
      sequence: a.sequence,
      bays: Math.max(0, ...shelfRows.filter((s) => s.aisleId === a._id).map((s) => s.bay)),
    })),
  };
}

export async function getStoreById(id: string): Promise<Store> {
  const stores = await col<Store>("stores");
  const store = await stores.findOne({ _id: id, isActive: true });
  if (!store) throw notFound("Store");
  return store;
}
