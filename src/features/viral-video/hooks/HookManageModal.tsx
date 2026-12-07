import { useEffect, useState, type FormEvent } from "react";
import { VIRAL_HOOK_CATEGORIES } from "../../../../shared/viral-video";
import type { HookCategory, HookFields, HookView } from "../../../../shared/viral-video-hooks";
import { hookApi } from "../../../api/viral-video-hooks";
import { Modal } from "../../../components/ui/Modal";

interface Props {
  initialId?: string;
  onClose: () => void;
  onSaved: (hook: HookView) => void;
  onDeleted: (id: string) => void;
}
export function HookManageModal(props: Props) {
  const [id, setId] = useState(props.initialId ?? "");
  const [busy, setBusy] = useState(false);
  const [hooks, setHooks] = useState<HookView[] | null>(null);
  const [listError, setListError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function loadHooks() {
      const rows: HookView[] = [];
      let cursor: string | undefined;
      do {
        const page = await hookApi.list("all", cursor, controller.signal);
        rows.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !controller.signal.aborted);
      if (!controller.signal.aborted) setHooks(rows);
    }
    loadHooks().catch((error) => {
      if (!controller.signal.aborted) setListError(error.message);
    });
    return () => controller.abort();
  }, []);
  return (
    <Modal aria-label="管理开头钩子" className="hook-modal" onClose={props.onClose} dismissDisabled={busy}>
      <header>
        <h2>管理开头钩子</h2>
        <button disabled={busy} onClick={props.onClose}>
          关闭
        </button>
      </header>
      <label>
        选择钩子
        <select disabled={busy || !hooks} value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">新增钩子</option>
          {hooks?.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </select>
      </label>
      {listError && <p role="alert">{listError}</p>}
      {hooks ? (
        <HookForm key={id} {...props} hook={hooks.find((h) => h.id === id)} busy={busy} setBusy={setBusy} />
      ) : (
        !listError && <p role="status">正在加载钩子…</p>
      )}
    </Modal>
  );
}
function HookForm({
  hook,
  busy,
  setBusy,
  onSaved,
  onDeleted,
}: Props & { hook?: HookView; busy: boolean; setBusy: (v: boolean) => void }) {
  const [source, setSource] = useState(hook?.videoSourceKind ?? "upload");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const name = String(data.get("name") ?? "").trim();
      const intro = String(data.get("intro") ?? "").trim();
      const sort = String(data.get("sort") ?? "").trim();
      const sortOrder = Number(sort);
      if (!name || [...name].length > 40) throw new Error("名称须为 1 至 40 字");
      if (!intro || [...intro].length > 200) throw new Error("镜头手法须为 1 至 200 字");
      if (!sort || !Number.isInteger(sortOrder) || sortOrder < -2147483648 || sortOrder > 2147483647)
        throw new Error("排序须为 32 位整数");
      const fields: Partial<HookFields> = {
        name,
        intro,
        sortOrder,
        categoryCode: data.get("category") as HookCategory,
      };
      if (source === "external_url")
        Object.assign(fields, {
          videoSourceKind: source,
          externalVideoUrl: data.get("url"),
          externalCoverUrl: data.get("coverUrl") || null,
          durationSeconds: Number(data.get("duration")),
        });
      else {
        const video = data.get("video") as File;
        const cover = data.get("cover") as File;
        if (video?.size)
          Object.assign(
            fields,
            { videoSourceKind: source },
            await hookApi.upload(video, cover?.size ? cover : undefined),
          );
        else if (cover?.size || !hook || hook.videoSourceKind !== source)
          throw new Error("请选择要上传的视频");
      }
      onSaved(await hookApi.save(hook?.id, fields));
    });
  }
  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <label>
          名称
          <input name="name" required maxLength={40} defaultValue={hook?.name} />
        </label>
        <label>
          分类
          <select name="category" defaultValue={hook?.categoryCode}>
            {Object.entries(VIRAL_HOOK_CATEGORIES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          镜头手法
          <textarea name="intro" required maxLength={200} defaultValue={hook?.intro} />
        </label>
        <label>
          排序
          <input type="number" name="sort" defaultValue={hook?.sortOrder ?? 0} />
        </label>
        <label>
          视频来源
          <select value={source} onChange={(e) => setSource(e.target.value as HookFields["videoSourceKind"])}>
            <option value="upload">本地上传视频（2–15s MP4/MOV）</option>
            <option value="external_url">外部公网 HTTPS 链接</option>
          </select>
        </label>
        {source === "upload" ? (
          <>
            <label>
              视频文件
              <input
                type="file"
                name="video"
                accept=".mp4,.mov"
                required={!hook || hook.videoSourceKind !== source}
              />
            </label>
            <label>
              视频封面（选填）
              <input type="file" name="cover" accept="image/jpeg,image/png,image/webp" />
            </label>
          </>
        ) : (
          <>
            <label>
              视频链接
              <input type="url" name="url" required defaultValue={hook?.externalVideoUrl ?? ""} />
            </label>
            <label>
              封面链接（选填）
              <input type="url" name="coverUrl" defaultValue={hook?.externalCoverUrl ?? ""} />
            </label>
            <label>
              时长（秒）
              <input
                type="number"
                name="duration"
                min={2}
                max={15}
                step="any"
                required
                defaultValue={hook?.durationSeconds}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          {hook && (
            <button
              type="button"
              onClick={() =>
                confirm
                  ? void run(async () => {
                      await hookApi.remove(hook.id);
                      onDeleted(hook.id);
                    })
                  : setConfirm(true)
              }
            >
              {confirm ? "确认删除" : "删除钩子"}
            </button>
          )}
          <button className="btn-primary" type="submit">
            {busy ? "处理中…" : "保存钩子"}
          </button>
        </footer>
      </fieldset>
    </form>
  );
}
