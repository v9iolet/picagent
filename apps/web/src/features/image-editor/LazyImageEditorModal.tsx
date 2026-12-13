import { lazy, Suspense, type ComponentProps } from "react";

const ImageEditorModal = lazy(() => import("./ImageEditorModal").then(module => ({ default: module.ImageEditorModal })));

export function LazyImageEditorModal(props: ComponentProps<typeof ImageEditorModal>) {
  return (
    <Suspense fallback={<div className="fixed right-4 bottom-4 z-50 rounded-lg bg-primary px-4 py-2 text-white shadow-md" role="status">正在加载图片编辑器…</div>}>
      <ImageEditorModal {...props} />
    </Suspense>
  );
}
