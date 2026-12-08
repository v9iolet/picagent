import { useGuestPreview, GuestPreviewEmptyState } from "../../../components/GuestPreviewEmptyState";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VIRAL_CREATOR_ATTRIBUTES, VIRAL_MARKETS } from "../../../../shared/viral-video";
import type { CreatorForm, CreatorMarket, CreatorView } from "../../../../shared/viral-video-creators";
import { deleteCreator, generateCreator, listCreators, uploadCreator } from "../../../api/viral-video-creators";
import "./creators.css";

const labels = { gender: "性别", ethnicity: "外貌特征", age: "年龄段", bodyType: "身材" };
const accept = "image/png,image/jpeg,image/webp";

function CreatorCard({ creator, selected, toggle, remove, disabled }: {
  creator: CreatorView; selected: boolean; toggle: () => void; remove?: () => void; disabled: boolean;
}) {
  const [preview, setPreview] = useState<{ left: number; top: number } | null>(null);
  return <article className="creator-card" onMouseLeave={() => setPreview(null)}>
    <button type="button" aria-label={creator.name} aria-pressed={selected} onClick={toggle}
      onMouseEnter={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const width = Math.min(280, window.innerWidth - 16);
        setPreview({ left: Math.max(8, rect.right + width + 16 <= window.innerWidth ? rect.right + 8 : rect.left - width - 8),
          top: Math.max(8, Math.min(rect.top, window.innerHeight - 382)) });
      }}>
      <img src={creator.thumbnailUrl} alt="" /><span>{creator.name}</span>
    </button>
    {remove && <button className="creator-remove" type="button" aria-label={`删除${creator.name}`} disabled={disabled} onClick={remove}>×</button>}
    {preview && createPortal(<img className="creator-preview" alt="" src={creator.imageUrl} style={preview}/>, document.body)}
  </article>;
}

function PresetManager({ onClose, onSaved, onDeleted }: {
  onClose: () => void; onSaved: () => void; onDeleted: (creator: CreatorView) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [creators, setCreators] = useState<CreatorView[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    listCreators("system", undefined, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setCreators(rows); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [revision]);
  async function update(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
      refresh(value => value + 1);
    } catch (err) { setError(err instanceof Error ? err.message : "操作失败"); }
    finally { setBusy(false); }
  }
  return createPortal(<dialog ref={dialog} onCancel={onClose} className="creator-dialog">
    <header><h3>管理预设</h3><button type="button" onClick={onClose}>关闭</button></header>
    <form onSubmit={async event => {
      event.preventDefault();
      event.stopPropagation();
      const form = event.currentTarget;
      const data = new FormData(form);
      const file = data.get("portrait");
      const name = String(data.get("name")).trim();
      const profileSummary = String(data.get("summary")).trim();
      const regionKeys = data.getAll("market") as CreatorMarket[];
      await update(async () => {
        if (!(file instanceof File) || !regionKeys.length || !name || [...name].length > 40 || !profileSummary || [...profileSummary].length > 300)
          throw new Error("请选择市场，填写 1–40 字名称与 1–300 字人物特征简述");
        await uploadCreator(file, { name, profileSummary, regionKeys });
        form.reset();
        onSaved();
      });
    }}>
      <label>名称<input name="name" required /></label>
      <label>人物特征简述<textarea name="summary" required /></label>
      <fieldset><legend>适用市场</legend>{Object.entries(VIRAL_MARKETS).map(([key, label]) =>
        <label key={key}><input type="checkbox" name="market" value={key}/>{label}</label>)}</fieldset>
      <label>达人肖像<input type="file" name="portrait" accept={accept} required /></label>
      <button disabled={busy}>新增预设</button>
    </form>
    {error && <p role="alert">{error}</p>}
    <ul>{creators.map(row => <li key={row.id}>{row.name}<button type="button" disabled={busy} onClick={() => void update(async () => {
      await deleteCreator(row.id);
      onDeleted(row);
    })}>删除</button></li>)}</ul>
  </dialog>, document.body);
}

export interface CreatorSelectorProps {
  market?: CreatorMarket;
  selected: CreatorView | null;
  onChange: (creator: CreatorView | null) => void;
}
export function CreatorSelectorSection({ market, selected, onChange }: CreatorSelectorProps) {
  const { guest, allowAction } = useGuestPreview();
  const [tab, setTab] = useState<"library" | "generate">("library");
  const [scope, setScope] = useState<"system" | "mine">("system");
  const [manage, setManage] = useState(false);
  const listMarket = scope === "system" ? market : undefined;
  const listKey = scope + "/" + (listMarket ?? "");
  const [list, setList] = useState<{ key: string; rows: CreatorView[] }>({ key: "", rows: [] });
  const rows = list.key === listKey ? list.rows : [];
  const [generated, setGenerated] = useState<CreatorView[]>([]);
  const [revision, refresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState<CreatorForm>({ gender: "any", ethnicity: "east_asian", age: "young_adult", bodyType: "standard", appearanceDetail: "" });
  const current = useRef(selected);
  current.current = selected;
  const count = [...(form.appearanceDetail ?? "")].length;

  useEffect(() => {
    if (tab !== "library" || (guest && scope === "mine")) return;
    const controller = new AbortController();
    setLoading(true);

    setError("");
    listCreators(scope, listMarket, controller.signal)
      .then(items => { if (!controller.signal.aborted) setList({ key: listKey, rows: items }); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [tab, listKey, scope, listMarket, revision]);

  async function run(action: string, task: () => Promise<void>) {
    if (!allowAction()) return false;
    setBusy(action);
    setError("");
    try { await task(); return true; }
    catch (err) { setError(err instanceof Error ? err.message : "操作失败"); return false; }
    finally { setBusy(""); }
  }
  function forgetCreator(row: CreatorView) {
    setGenerated(items => items.filter(item => item.id !== row.id));
    setList(list => ({ ...list, rows: list.rows.filter(item => item.id !== row.id) }));
    if (current.current?.id === row.id) onChange(null);
  }
  function remove(row: CreatorView) {
    void run("delete", async () => {
      await deleteCreator(row.id);
      forgetCreator(row);
    });
  }
  function showManager(open: boolean) {
    setError("");
    setManage(open);
  }
  const shown = tab === "generate" ? generated :
    scope === "system" && selected?.sourceKind === "system_preset" && !rows.some(row => row.id === selected.id)
      ? [selected, ...rows] : rows;
  return <section className="creator-section" aria-label="出镜达人">
    <header><h3>出镜达人</h3>{selected && <span className="creator-selection">{selected.name} <button type="button" onClick={() => onChange(null)}>清除选中</button></span>}</header>
    <nav aria-label="达人来源">{(["library", "generate"] as const).map(key =>
      <button type="button" key={key} aria-pressed={key === tab} onClick={() => setTab(key)}>{key === "library" ? "达人库" : "AI 生成达人"}</button>)}</nav>
    {tab === "library" ? <nav aria-label="达人库分类">
      <button type="button" aria-pressed={scope === "system"} onClick={() => setScope("system")}>系统推荐</button>
      <button type="button" aria-pressed={scope === "mine"} onClick={() => setScope("mine")}>我的达人</button>
      <button className="creator-manage" type="button" onClick={() => allowAction() && showManager(true)}>管理预设</button>
    </nav> : <>
      <div className="creator-fields">{(Object.keys(labels) as (keyof typeof labels)[]).map(key =>
        <label key={key}>{labels[key]}<select value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })}>
          {Object.entries(VIRAL_CREATOR_ATTRIBUTES[key]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>)}</div>
      <label>外貌细节<textarea value={form.appearanceDetail} aria-invalid={count > 300} onChange={e => setForm({ ...form, appearanceDetail: e.target.value })}/></label>
      <small>{count} / 300</small>
      <button type="button" disabled={!!busy || count > 300} onClick={() => void run("generate", async () => {
        const creator = await generateCreator({ ...form, market });
        setGenerated(items => [creator, ...items]);
        onChange(creator);
        refresh(n => n + 1);
      })}>{busy === "generate" ? "正在生成达人…" : "AI 生成达人"}</button>
      <h4>本次已生成</h4>
    </>}
    {tab === "library" && loading && <small role="status">正在加载达人…</small>}
    <div className="creator-grid">
      {guest && tab === "library" && scope === "mine" && <GuestPreviewEmptyState name="我的达人" description="上传或管理自己的出镜达人。" />}
      {tab === "library" && scope === "mine" && <label className="creator-upload">{busy === "upload" ? "正在上传…" : "+ 上传达人"}
        <input type="file" accept={accept} onClick={event => { if (!allowAction()) event.preventDefault(); }} disabled={!!busy} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void run("upload", async () => { await uploadCreator(file); refresh(n => n + 1); });
        }}/></label>}
      {shown.map(row => <CreatorCard key={row.id} creator={row} selected={selected?.id === row.id}
        toggle={() => onChange(selected?.id === row.id ? null : row)} disabled={!!busy}
        remove={tab === "library" && scope === "mine" ? () => remove(row) : undefined}/>)}
    </div>
    {error && !manage && <p role="alert">{error}</p>}
    {manage && <PresetManager onClose={() => showManager(false)} onDeleted={forgetCreator}
      onSaved={() => { if (scope === "system") refresh(n => n + 1); }}/>}
  </section>;
}
