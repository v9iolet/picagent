import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { CreatorMarket, CreatorView } from "../shared/viral-video-creators";
import { CreatorSelectorSection } from "../src/features/viral-video/creators/CreatorSelectorSection";

function Harness() {
  const [market, setMarket] = useState<CreatorMarket>("north_america");
  const [creator, select] = useState<CreatorView | null>(null);
  return <main style={{ width: 440 }}>
    <label>目标市场<select value={market} onChange={event => setMarket(event.target.value as CreatorMarket)}>
      <option value="north_america">北美</option><option value="japan">日本</option></select></label>
    <CreatorSelectorSection market={market} selected={creator} onChange={select}/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Harness/>);
