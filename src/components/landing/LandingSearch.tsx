import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { type Product } from "@/lib/db";
import { BRANDS } from "@/lib/brands";
import { LandingProductCard } from "./LandingProductCard";

export function LandingSearch({ products }: { products: Product[] }) {
  const { lang } = useI18n();
  const [search, setSearch] = useState("");
  const ar = lang === "ar";
  const label = ar ? "البحث عن منتج" : "Search products";
  const query = search.trim().toLocaleLowerCase();
  const results = query ? products.filter((product) =>
    [product.name, product.nameAr, product.sku, BRANDS[product.brand].name, BRANDS[product.brand].nameAr]
      .some((value) => value.toLocaleLowerCase().includes(query)),
  ).slice(0, 12) : [];
  return (
    <Dialog onOpenChange={(open) => { if (!open) setSearch(""); }}>
      <DialogTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label={label}><Search size={18} /></Button></DialogTrigger>
      <DialogContent className="lb-search" dir={ar ? "rtl" : "ltr"}>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription className="sr-only">{ar ? "ابحث بالاسم أو العلامة التجارية" : "Search by name or brand"}</DialogDescription>
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label={label}
          placeholder={ar ? "اسم المنتج أو العلامة التجارية" : "Product name or brand"} />
        {query && !results.length && <p role="status">{ar ? "لا توجد نتائج." : "No products found."}</p>}
        <div className="lb-product-grid">{results.map((product) => <LandingProductCard key={product.id} product={product} />)}</div>
      </DialogContent>
    </Dialog>
  );
}
