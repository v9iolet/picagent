import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@picagent/web/lib/query";
import "@picagent/web/styles/tailwind.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { CreatorMarket, CreatorView } from "@picagent/shared/viral-video-creators";
import { CreatorSelectorSection } from "@picagent/web/features/viral-video/creators/CreatorSelectorSection.tsx";

function Harness() {
  const [market, setMarket] = useState<CreatorMarket>("china");
  const [creator, select] = useState<CreatorView | null>(null);
  return <main style={{ width: 440 }}>
    <label>目标市场<select value={market} onChange={event => setMarket(event.target.value as CreatorMarket)}>
      <option value="china">中国</option><option value="japan">日本</option></select></label>
    <CreatorSelectorSection market={market} selected={creator} onChange={select}/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={createQueryClient()}><Harness/></QueryClientProvider>);
