import * as React from "react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { Product } from "@/lib/db";
import { logOperation } from "@/lib/logs";
import { FILS_PER_KWD, fromFils, toFils } from "@/lib/checkoutMoney";

export interface CartItem {
  productId: string;
  name: string;
  nameAr: string;
  brand: string;
  image: string;
  /** Unit price in KWD as the catalog showed it when the item was added. */
  price: number;
  quantity: number;
}

interface CartContextValue {
  items: CartItem[];
  count: number;
  subtotal: number;
  /** Subtotal in integer fils: the sum of every line, with no floating-point drift. */
  subtotalFils: number;
  add: (product: Product, qty?: number) => void;
  remove: (productId: string) => void;
  setQuantity: (productId: string, qty: number) => void;
  clear: () => void;
  /**
   * Replaces unit prices with the server's after the catalog moved. Returns how
   * many items changed.
   */
  syncUnitPrices: (prices: ReadonlyArray<{ productId: string; priceFils: number }>) => number;
}

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "curemed.cart.v1";

function readStorage(): CartItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((i) => i && typeof i.productId === "string");
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => readStorage());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* ignore */
    }
  }, [items]);

  const value = useMemo<CartContextValue>(() => {
    const count = items.reduce((sum, i) => sum + i.quantity, 0);
    const subtotalFils = items.reduce((sum, i) => sum + toFils(i.price) * i.quantity, 0);
    return {
      items,
      count,
      subtotal: fromFils(subtotalFils),
      subtotalFils,
      add: (product, qty = 1) => {
        setItems((prev) => {
          const existing = prev.find((i) => i.productId === product.id);
          if (existing) {
            return prev.map((i) =>
              i.productId === product.id ? { ...i, quantity: i.quantity + qty } : i,
            );
          }
          return [
            ...prev,
            {
              productId: product.id,
              name: product.name,
              nameAr: product.nameAr || product.name,
              brand: product.brand,
              image: product.mainImage,
              price: Number(product.price) || 0,
              quantity: qty,
            },
          ];
        });
        logOperation({ category: "cart", operation: "cart_add", status: "info", metadata: { product: product.name, productId: product.id, qty, price: product.price } });
      },
      remove: (productId) => {
        setItems((prev) => prev.filter((i) => i.productId !== productId));
        logOperation({ category: "cart", operation: "cart_remove", status: "info", metadata: { productId } });
      },
      setQuantity: (productId, qty) =>
        setItems((prev) =>
          prev
            .map((i) => (i.productId === productId ? { ...i, quantity: Math.max(1, qty) } : i))
            .filter((i) => i.quantity > 0),
        ),
      clear: () => setItems([]),
      syncUnitPrices: (prices) => {
        const latest = new Map(prices.map((p) => [p.productId, p.priceFils]));
        const changed = items.filter(
          (i) => latest.has(i.productId) && latest.get(i.productId) !== toFils(i.price),
        ).length;
        if (changed > 0) {
          setItems((prev) => prev.map((i) => {
            const priceFils = latest.get(i.productId);
            return priceFils === undefined ? i : { ...i, price: priceFils / FILS_PER_KWD };
          }));
        }
        return changed;
      },
    };
  }, [items]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside <CartProvider>");
  return ctx;
}