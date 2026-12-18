import { redirect } from "next/navigation";

/**
 * The global Balances page is gone (stock split 2026-12-17): each Stock menu
 * shows the balances of its own items. `/stock` keeps working as a URL - the
 * sidebar group header, old bookmarks and the dashboard KPI all land on the
 * raw-material menu, which is the natural landing page for stock.
 */
export default async function StockIndexPage() {
  redirect("/stock/raw");
}
