import { useNavigate } from "@tanstack/react-router";
import { Button } from "../../components/shadcn/button";

export function ProductLinks({ productCardId, completed = false }: { productCardId: string; completed?: boolean }) {
  const navigate = useNavigate();
  const destinations = [
    ["/create/suite", completed ? "去生成商品套图" : "去套图"],
    ["/create/replica", completed ? "去爆品图复刻" : "去复刻"],
    ["/create/aplus", "生成 A+"],
    ["/create/viral-video", "生成爆款视频"],
  ] as const;
  return <div className="flex flex-wrap gap-1.5">
    {destinations.map(([to, label]) => <Button key={to} variant="outline" size="sm" type="button"
      onClick={() => void navigate({ to, search: { productCardId } })}>{label}</Button>)}
  </div>;
}
