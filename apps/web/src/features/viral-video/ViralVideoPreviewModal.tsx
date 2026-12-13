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
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const selected = currentVersion(task);
  const latest = task.versions[task.versions.length - 1];
  const [tab, setTab] = useState(mode === "edit" ? "script" : mode);
  const [text, setText] = useState(selected.videoPrompt);
  const [loop, setLoop] = useState(false);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    if (mode === "edit") editor.current?.focus();
    return () => el.close();
  }, [mode]);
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
    <dialog
      ref={dialog}
      className="vv-preview"
      aria-label="视频预览与改词"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true],video")) return;
        if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <header>
        <h2>
          {task.ordinal} · {task.title}
        </h2>
        <button type="button" aria-label="关闭预览" onClick={close}>
          ×
        </button>
      </header>
      <div className="vv-preview-body">
        <section className="vv-player">
          {selected.videoUrl ? (
            <video key={selected.id} src={selected.videoUrl} controls autoPlay loop={loop} playsInline />
          ) : (
            <div className="vv-player-empty">
              {latest.status === "failed" ? (
                <>
                  <strong>视频生成失败</strong>
                  <small>{latest.errorMessage || "视频服务未返回成片"}</small>
                </>
              ) : <span>等待成片</span>}
            </div>
          )}
          <div className="vv-row">
            <button type="button" disabled={task === batch.tasks[0]} onClick={() => move(-1)}>
              上一条
            </button>
            <label>
              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
              循环播放
            </label>
            <button
              type="button"
              disabled={task === batch.tasks[batch.tasks.length - 1]}
              onClick={() => move(1)}
            >
              下一条
            </button>
          </div>
        </section>
        <section>
          <nav className="vv-view-tabs" aria-label="视频预览详情">
            {(
              [
                ["script", "分镜与提示词"],
                ...(post ? [["copy", "社媒发布文案"]] : []),
                ["snapshot", "生成参数快照"],
              ] as const
            ).map(([key, label]) => (
              <button
                type="button"
                key={key}
                aria-pressed={tab === key}
                onClick={() => setTab(key as typeof tab)}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === "script" && (
            <>
              <h3>中文分镜与台词摘要</h3>
              <p>{task.storyboardSummary}</p>
              <Versions task={task} {...actions} />
              <small className="vv-template">
                提示词模板 {selected.promptTemplateSnapshot.code} · v
                {selected.promptTemplateSnapshot.versionNo}
              </small>
              <label>
                最终视频提示词
                <textarea
                  ref={editor}
                  rows={9}
                  value={text}
                  maxLength={4000}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <small>{"{{IMAGE_1}} = 第 1 张商品图，{{VIDEO_1}} = 开头钩子视频"}</small>
              <div className="vv-row">
                <button type="button" onClick={() => setText(selected.videoPrompt)}>
                  重置为当前版本原词
                </button>
                <button
                  type="button"
                  disabled={actions.busy || inFlight(latest) || !text.trim()}
                  onClick={() => regenerate(text)}
                >
                  按修改生成新版本（v{latest.versionNo + 1}）
                </button>
              </div>
              {inFlight(latest) && <VersionProgress key={latest.id} version={latest} />}
              {latest.status === "failed" && (
                <p role="alert">
                  v{latest.versionNo} 生成失败 · {latest.errorMessage}
                </p>
              )}
            </>
          )}
          {tab === "copy" && post && (
            <div className="vv-copy-panel">
              {parts.map(([name, value]) => (
                <section className="vv-copy-card" key={name}>
                  <div className="vv-copy-card-head">
                    <h3>{name}</h3>
                    <button type="button" className="vv-copy-btn" onClick={() => void copy(value, name)}>
                      复制{name}
                    </button>
                  </div>
                  {name === "#话题标签" ? (
                    <div className="vv-hashtag-list">
                      {post.hashtags.map((tag, index) => <span className="vv-hashtag" key={index}>{tag}</span>)}
                    </div>
                  ) : (
                    <p className={name === "标题" ? "vv-copy-title" : "vv-copy-desc"}>{value}</p>
                  )}
                </section>
              ))}
              <div className="vv-copy-actions">
                <button
                  type="button"
                  className="vv-copy-all"
                  onClick={() => void copy(parts.map((p) => p[1]).join("\n\n"), "完整发布文案")}
                >
                  一键复制完整发布文案
                </button>
                <p role="status" className="vv-copy-feedback">{feedback}</p>
              </div>
            </div>
          )}
          {tab === "snapshot" && (
            <dl>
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
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </dialog>
  );
}
