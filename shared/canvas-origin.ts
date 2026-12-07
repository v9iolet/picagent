// 历史套图可能没有显式 origin，仍可打开画布。
export function canvasExcludedBatch(origin?: string): string | undefined {
  switch (origin) {
    case "replica": return "复刻批次";
    case "aplus": return "A+详情批次";
    case "viral_video": return "爆款视频批次";
  }
}
