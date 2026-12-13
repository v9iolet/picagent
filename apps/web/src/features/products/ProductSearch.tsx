import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "../../components/shadcn/button";
import { Input } from "../../components/shadcn/input";
import { useProductList } from "./product-queries";
import type { ProductCardStatus } from "@picagent/shared/product-card";

export function useProductSearch(limit: number, onReset?: () => void) {
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<ProductCardStatus | "all">("published");
  const [page, setPage] = useState(1);
  const list = useProductList({ status, keyword, limit, offset: (page - 1) * limit });
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / limit));
  function changePage(next: number) {
    setPage(next);
    onReset?.();
  }
  function search(value: string) {
    setInput(value);
    setKeyword(value.trim());
    changePage(1);
  }
  useEffect(() => {
    if (input.trim() === keyword) return;
    const timer = window.setTimeout(() => search(input), 200);
    return () => window.clearTimeout(timer);
  }, [input, keyword]);
  useEffect(() => {
    if (list.data && page > pages) changePage(pages);
  }, [list.data, page, pages]);

  return {
    status, list, keyword,
    filter(next: typeof status) { setStatus(next); changePage(1); },
    reset() { setInput(""); setKeyword(""); setStatus("published"); setPage(1); },
    searchBar: <form className="flex min-w-0 items-center gap-2" onSubmit={event => {
      event.preventDefault();
      if (keyword === input.trim() && page === 1) void list.refetch();
      search(input);
    }}>
      <Input type="search" aria-label="搜索商品信息卡" placeholder="搜索商品名称或核心卖点"
        value={input} onChange={event => setInput(event.target.value)} />
      {input && <Button type="button" variant="ghost" size="icon" aria-label="清除搜索" onClick={() => search("")}><X /></Button>}
      <Button variant="outline" className="shrink-0">搜索</Button>
    </form>,
    pagination: <footer aria-label="商品库分页" className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">第 {page} / {pages} 页 · 共 {total} 款</span>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" disabled={list.isFetching || page <= 1} onClick={() => changePage(page - 1)}>上一页</Button>
        <Button type="button" size="sm" variant="outline" disabled={list.isFetching || page >= pages} onClick={() => changePage(page + 1)}>下一页</Button>
      </div>
    </footer>,
  };
}
