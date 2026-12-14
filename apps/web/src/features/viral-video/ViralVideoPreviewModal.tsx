import { Badge } from "../../components/shadcn/badge";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { Dialog, DialogContent, DialogTitle } from "../../components/shadcn/dialog";
import { Switch } from "../../components/shadcn/switch";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../components/shadcn/tabs";
import { Textarea } from "../../components/shadcn/textarea";
import { useEffect, useRef, useState } from "react";
import { currentVersion, inFlight, type ViralBatchState, type ViralTask } from "../../api/viral-video";
import { VIRAL_LANGUAGES, VIRAL_MARKETS, VIRAL_PLATFORM_RATIOS } from "@picagent/shared/viral-video";
import { Versions, VersionProgress, type PreviewMode, type TaskActions } from "./ViralVideoResultCard";

export function inputLabels(batch: ViralBatchState) {
  const input = batch.inputSnapshot;
  const label = (labels: Record<string, string>, value: string) => labels[value] ?? value;
  return [
    label(VIRAL_MARKETS, input.market),
    label(VIRAL_LANGUAGES, input.language),
    label(VIRAL_PLATFORM_RATIOS, input.platformRatio) + " " + input.platformRatio.split("-")[1],
    input.durationSeconds + "s",
  ];
}

export function ViralVideoPreviewModal({
  batch,
  task,
  mode,
  close,
  move,
  regenerate,
  error,
  ...actions
}: TaskActions & {
  batch: ViralBatchState;
  task: ViralTask;
  mode: PreviewMode;
  close(): void;
  move(offset: number): void;
  regenerate(text: string): void;
  error: string;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const selected = currentVersion(task);
  const latest = task.versions[task.versions.length - 1];
  const [tab, setTab] = useState(mode === "edit" ? "script" : mode);
  const [text, setText] = useState(selected.videoPrompt);
  const [loop, setLoop] = useState(false);
  const [feedback, setFeedback] = useState("");
  useEffect(() => setText(selected.videoPrompt), [selected.id, selected.videoPrompt]);
  async function copy(value: string, name: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("已复制" + name);
    } catch {
      setFeedback("复制失败，请选中文字手动复制");
    }
  }
  const post = task.postCopy;
  const parts = post
    ? [
        ["标题", post.title],
        ["正文描述", post.description],
        ["#话题标签", post.hashtags.join(" ")],
      ]
    : [];
  const creator = batch.creatorSnapshot;
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="w-[min(1024px,95vw)] grid-cols-1 gap-3 p-5 text-sm"
      aria-describedby={undefined} aria-labelledby={undefined} aria-label="视频预览与改词"
      onOpenAutoFocus={e => {
        e.preventDefault();
        if (mode === "edit") editor.current?.focus();
        else (e.currentTarget as HTMLElement).focus();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true],video,[role=tab]")) return;
        if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <header className="flex items-center justify-between gap-2">
        <DialogTitle className="m-0 truncate text-lg">
          {task.ordinal} · {task.title}
        </DialogTitle>
        <Button variant="outline" type="button" aria-label="关闭预览" onClick={close}>
          ×
        </Button>
      </header>
      <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section aria-label="视频播放器" className="grid min-w-0 content-start gap-2">
          {selected.videoUrl ? (
            <video className="h-[min(62vh,620px)] w-full rounded-lg bg-black object-contain" key={selected.id} src={selected.videoUrl} controls autoPlay loop={loop} playsInline />
          ) : (
            <div className="grid h-60 place-content-center gap-2 rounded-lg bg-muted text-center">
              {latest.status === "failed" ? (
                <>
                  <strong>视频生成失败</strong>
                  <small>{latest.errorMessage || "视频服务未返回成片"}</small>
                </>
              ) : <span>等待成片</span>}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" type="button" disabled={task === batch.tasks[0]} onClick={() => move(-1)}>
              上一条
            </Button>
            <label className="flex items-center gap-2">
              <Switch checked={loop} onCheckedChange={setLoop} />
              循环播放
            </label>
            <Button variant="outline"
              type="button"
              disabled={task === batch.tasks[batch.tasks.length - 1]}
              onClick={() => move(1)}
            >
              下一条
            </Button>
          </div>
        </section>
        <Tabs className="min-w-0 [overflow-wrap:anywhere] md:max-h-[68vh] md:overflow-y-auto"
          value={tab} onValueChange={value => setTab(value as typeof tab)}>
          <TabsList className="max-w-full flex-wrap" aria-label="视频预览详情">
            <TabsTrigger value="script">分镜与提示词</TabsTrigger>
            {post && <TabsTrigger value="copy">社媒发布文案</TabsTrigger>}
            <TabsTrigger value="snapshot">生成参数快照</TabsTrigger>
          </TabsList>
          <TabsContent value="script" className="grid content-start gap-2 [&_h3]:m-0 [&_p]:m-0 [&_small]:text-muted-foreground">
              <h3>中文分镜与台词摘要</h3>
              <p>{task.storyboardSummary}</p>
              <Versions task={task} {...actions} />
              <small>
                提示词模板 {selected.promptTemplateSnapshot.code} · v
                {selected.promptTemplateSnapshot.versionNo}
              </small>
              <label>
                最终视频提示词
                <Textarea className="mt-1 resize-y"
                  ref={editor}
                  rows={9}
                  value={text}
                  maxLength={4000}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <small>{"{{IMAGE_1}} = 第 1 张商品图，{{VIDEO_1}} = 开头钩子视频"}</small>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="outline" type="button" onClick={() => setText(selected.videoPrompt)}>
                  重置为当前版本原词
                </Button>
                <Button
                  type="button"
                  disabled={actions.busy || inFlight(latest) || !text.trim()}
                  onClick={() => regenerate(text)}
                >
                  按修改生成新版本（v{latest.versionNo + 1}）
                </Button>
              </div>
              {inFlight(latest) && <VersionProgress key={latest.id} version={latest} />}
              {latest.status === "failed" && (
                <p role="alert">
                  v{latest.versionNo} 生成失败 · {latest.errorMessage}
                </p>
              )}
          </TabsContent>
          {post && <TabsContent value="copy" className="grid content-start gap-3">
              {parts.map(([name, value]) => (
                <Card className="min-w-0 gap-1 p-3" key={name}>
                  <div className="flex items-center justify-between [&_h3]:m-0 [&_h3]:text-sm">
                    <h3>{name}</h3>
                    <Button variant="outline" type="button" size="sm" onClick={() => void copy(value, name)}>
                      复制{name}
                    </Button>
                  </div>
                  {name === "#话题标签" ? (
                    <div role="group" aria-label="话题标签列表" className="flex flex-wrap gap-2">
                      {post.hashtags.map((tag, index) => <Badge variant="secondary" key={index}>{tag}</Badge>)}
                    </div>
                  ) : (
                    <p className="m-0 whitespace-pre-wrap">{value}</p>
                  )}
                </Card>
              ))}
              <div className="grid gap-1">
                <Button
                  type="button"
                  className="bg-[#18181b] text-white! hover:bg-[#27272a]"
                  onClick={() => void copy(parts.map((p) => p[1]).join("\n\n"), "完整发布文案")}
                >
                  一键复制完整发布文案
                </Button>
                <p role="status" className="m-0 text-center text-xs">{feedback}</p>
              </div>
          </TabsContent>}
          <TabsContent value="snapshot">
            <dl className="grid gap-2 [&_div]:flex [&_div]:justify-between [&_dt]:text-muted-foreground">
              {[
                ...["目标市场", "视频语言", "平台与比例", "时长"].map((name, i) => [
                  name,
                  inputLabels(batch)[i],
                ]),
                ["分辨率", batch.inputSnapshot.resolution],
                ["模型", selected.modelId],
                ["渠道", selected.channelSnapshot?.channelName],
                [
                  "商品信息卡",
                  batch.productCardSnapshot &&
                    batch.productCardSnapshot.name + " · v" + batch.productCardSnapshot.revision,
                ],
                ["参考开头钩子", batch.hookSnapshot?.name],
                ["出镜达人", creator?.name],
              ].map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
              {creator && (
                <img
                  width="80"
                  alt={creator.name}
                  src={"/api/viral-video/" + batch.suiteId + "/creator-thumbnail"}
                />
              )}
            </dl>
          </TabsContent>
          {error && <p role="alert">{error}</p>}
        </Tabs>
      </div>
    </DialogContent>
    </Dialog>
  );
}
