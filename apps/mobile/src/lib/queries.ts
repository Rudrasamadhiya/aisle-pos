/**
 * Data hooks (TanStack Query). Product and cart screens poll every 15 s
 * while visible, so a price change made in the admin portal reaches the
 * shopper's phone without a manual refresh.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { useSession } from "./session";
import type { AisleContents, AisleSummary, CartResponse, CartStatus, CheckoutCode, HomeFeed, OrderDetail, OrderSummary, ProductCard, ProductDetail, Profile, StoreInfo } from "./types";

export const qk = {
  store: ["store"] as const,
  home: (t: string | null) => ["home", t] as const,
  search: (q: string, diet: string | null) => ["search", q, diet] as const,
  product: (id: string) => ["product", id] as const,
  category: (slug: string) => ["category", slug] as const,
  aisles: ["aisles"] as const,
  aisle: (code: string) => ["aisle", code] as const,
  cart: ["cart"] as const,
  me: ["me"] as const,
  orders: ["orders"] as const,
  order: (id: string) => ["order", id] as const,
};

export function useStoreInfo() {
  const { ready } = useSession();
  return useQuery({ queryKey: qk.store, queryFn: () => api<StoreInfo>("/store"), enabled: ready, staleTime: 5 * 60_000 });
}

export function useHome() {
  const { ready, token } = useSession();
  return useQuery({ queryKey: qk.home(token), queryFn: () => api<HomeFeed>("/home"), enabled: ready, staleTime: 60_000 });
}

export function useSearch(q: string, diet: string | null) {
  const { ready } = useSession();
  const term = q.trim();
  return useQuery({
    queryKey: qk.search(term, diet),
    queryFn: ({ signal }) => api<{ results: ProductCard[] }>(`/search?q=${encodeURIComponent(term)}${diet ? `&diet=${diet}` : ""}`, { signal }),
    enabled: ready && term.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useProduct(id: string) {
  const { ready } = useSession();
  return useQuery({ queryKey: qk.product(id), queryFn: () => api<{ product: ProductDetail }>(`/products/${id}`).then((r) => r.product), enabled: ready && Boolean(id), refetchInterval: 15_000 });
}

export function useCategory(slug: string) {
  const { ready } = useSession();
  return useQuery({ queryKey: qk.category(slug), queryFn: () => api<{ category: { name: string }; products: ProductCard[] }>(`/categories/${slug}`), enabled: ready && Boolean(slug) });
}

/** Store directory: what is in each aisle. Changes only when shelves are re-planned. */
export function useAisles() {
  const { ready } = useSession();
  return useQuery({ queryKey: qk.aisles, queryFn: () => api<{ aisles: AisleSummary[] }>("/aisles").then((r) => r.aisles), enabled: ready, staleTime: 5 * 60_000 });
}

export function useAisle(code: string | null) {
  const { ready } = useSession();
  return useQuery({ queryKey: qk.aisle(code ?? ""), queryFn: () => api<AisleContents>(`/aisles/${code}`), enabled: ready && Boolean(code), staleTime: 60_000 });
}

export function useCart() {
  const { ready, deviceId } = useSession();
  return useQuery({ queryKey: qk.cart, queryFn: () => api<CartResponse>("/cart"), enabled: ready && Boolean(deviceId), refetchInterval: 15_000 });
}

/**
 * Set a product's quantity in the cart. Optimistic: the stepper moves
 * instantly; the server's authoritative totals (with promotions) replace
 * the guess when they arrive, and a failure rolls back.
 */
export function useSetQuantity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { productId: string; quantity: number; via?: string; card?: ProductCard }) =>
      api<CartResponse>("/cart", { method: "PUT", body: { productId: v.productId, quantity: v.quantity, via: v.via } }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: qk.cart });
      const prev = qc.getQueryData<CartResponse>(qk.cart);
      if (prev) {
        const exists = prev.cart.lines.some((l) => l.productId === v.productId);
        let lines = prev.cart.lines.map((l) => (l.productId === v.productId ? { ...l, quantity: v.quantity, lineTotal: l.livePrice * v.quantity } : l)).filter((l) => l.quantity > 0);
        if (!exists && v.quantity > 0 && v.card) {
          lines = [{ productId: v.card.id, nameSnapshot: v.card.name, imageUrlSnapshot: v.card.imageUrl ?? undefined, quantity: v.quantity, unitPriceSnapshot: v.card.price, card: v.card, livePrice: v.card.price, priceChanged: false, lineTotal: v.card.price * v.quantity }, ...lines];
        }
        const total = lines.reduce((s, l) => s + l.lineTotal, 0);
        qc.setQueryData<CartResponse>(qk.cart, { cart: { ...prev.cart, lines, itemCount: lines.length, unitCount: lines.reduce((s, l) => s + l.quantity, 0), estimatedTotal: total, subtotal: total }, quote: prev.quote });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.cart, ctx.prev);
    },
    onSuccess: (data) => qc.setQueryData(qk.cart, data),
  });
}

export function useClearCart() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api<CartResponse>("/cart", { method: "DELETE" }), onSuccess: (d) => qc.setQueryData(qk.cart, d) });
}

export const issueCheckoutCode = () => api<CheckoutCode>("/cart/checkout-code", { body: {} });
export const fetchCartStatus = (cartId: string) => api<CartStatus>(`/cart/status?cartId=${cartId}`);
export const scanProduct = (code: string) => api<{ card: ProductCard }>(`/products/scan?code=${code}`).then((r) => r.card);

export function useMe() {
  const { ready, token } = useSession();
  return useQuery({ queryKey: qk.me, queryFn: () => api<Profile>("/me"), enabled: ready && Boolean(token) });
}

export function useOrders() {
  const { ready, token } = useSession();
  return useQuery({ queryKey: qk.orders, queryFn: () => api<{ orders: OrderSummary[] }>("/orders").then((r) => r.orders), enabled: ready && Boolean(token) });
}

export function useOrder(id: string) {
  const { ready, token } = useSession();
  return useQuery({ queryKey: qk.order(id), queryFn: () => api<{ order: OrderDetail }>(`/orders/${id}`).then((r) => r.order), enabled: ready && Boolean(token) && Boolean(id) });
}

export function useReorder() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (orderId: string) => api(`/orders/${orderId}/reorder`, { body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: qk.cart }) });
}
