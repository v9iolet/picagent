import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@picagent/web/lib/query";
import "@picagent/web/styles/tailwind.css";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { HookLibraryPanel } from "@picagent/web/features/viral-video/hooks/HookLibraryPanel.tsx";
import { HookReferenceField } from "@picagent/web/features/viral-video/hooks/HookReferenceField.tsx";
import type { HookView } from "@picagent/shared/viral-video-hooks";

function Example() {
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState<HookView | null>(null);
  return (
    <>
      <HookReferenceField value={value} onChange={setValue} onOpenLibrary={() => setVisible(true)} />
      <HookLibraryPanel visible={visible} value={value} onChange={setValue} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={createQueryClient()}><Example /></QueryClientProvider>);
