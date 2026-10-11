import { floorPlan, listCategories, pingDb, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

export const GET = route(async (req) => {
  const { store } = await shopContext(req, { needDevice: false });
  const [cats, plan, db] = await Promise.all([listCategories(), floorPlan(store._id), pingDb()]);
  const departments = cats.filter((c) => c.depth === 0).map((d) => ({
    id: d._id, slug: d.slug, name: d.name, icon: d.iconKey, color: d.colorToken,
    children: cats.filter((c) => c.parentId === d._id).map((c) => ({ id: c._id, slug: c.slug, name: c.name, productCount: c.productCount })),
  }));
  return {
    store: { id: store._id, code: store.code, name: store.name, address: store.address, phone: store.phone, openingHours: store.openingHours ?? [], location: store.location ?? null },
    departments,
    floorPlan: plan,
    serverTime: new Date().toISOString(),
    db: { ok: db.ok },
  };
});
