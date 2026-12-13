import { useQuery, type QueryClient } from "@tanstack/react-query";
import { productCardsApi, type ApiProductCard, type ApiProductCardListQuery } from "../../api/client";
import { useDraftScope } from "../../context/DraftBoundary";
import type { DraftScope } from "../../lib/draft-scope";
import { queryKeys } from "../../lib/query";

export function useProductList(filters: ApiProductCardListQuery) {
  const scope = useDraftScope();
  return useQuery({
    queryKey: queryKeys.productList(scope, filters),
    enabled: scope !== "guest",
    queryFn: () => productCardsApi.list(filters),
  });
}

export function useProduct(id?: string, enabled = true) {
  const scope = useDraftScope();
  return useQuery({
    queryKey: queryKeys.product(scope, id),
    enabled: enabled && scope !== "guest" && !!id,
    queryFn: () => productCardsApi.get(id!),
  });
}

export async function refreshProducts(client: QueryClient, scope: DraftScope, result: ApiProductCard | { id: string }) {
  const queryKey = queryKeys.product(scope, result.id);
  await client.cancelQueries({ queryKey });
  await client.invalidateQueries({ queryKey: queryKeys.productLists(scope) });
  if ("revision" in result) client.setQueryData(queryKey, result);
  else client.removeQueries({ queryKey });
}
