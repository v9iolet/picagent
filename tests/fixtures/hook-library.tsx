import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { HookLibraryPanel } from "../../src/features/viral-video/hooks/HookLibraryPanel";
import { HookReferenceField } from "../../src/features/viral-video/hooks/HookReferenceField";
import type { HookView } from "../../shared/viral-video-hooks";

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
createRoot(document.getElementById("root")!).render(<Example />);
