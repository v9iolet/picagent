export const createTools = [
  { id: "suite", label: "商品套图", path: "/create/suite", icon: "image" },
  { id: "canvas", label: "生图画布", path: "/create/canvas", icon: "columns" },
  { id: "replica", label: "爆品图复刻", path: "/create/replica", icon: "compare" },
  { id: "aplus", label: "A+详情", path: "/create/aplus", icon: "layers" },
  { id: "viral-video", label: "爆款视频", path: "/create/viral-video", icon: "video" },
] as const;

export type CreateToolId = (typeof createTools)[number]["id"];
