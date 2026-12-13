import { Fragment, useState } from "react";
import { VIRAL_TYPES, VIRAL_SHORT_DRAMA_TYPES } from "@picagent/shared/viral-video";
import type { Draft } from "./viral-video-draft-store";

function Stepper({
  name,
  count,
  min,
  full,
  setCount,
}: {
  name: string;
  count: number;
  min: number;
  full: boolean;
  setCount(n: number): void;
}) {
  return (
    <div className="vv-row">
      <button type="button" aria-label={"减少" + name} disabled={count <= min} onClick={() => setCount(count - 1)}>
        −
      </button>
      <output>{count}</output>
      <button type="button" aria-label={"增加" + name} disabled={full} onClick={() => setCount(count + 1)}>
        ＋
      </button>
    </div>
  );
}

export function CreationMode({
  draft,
  patch,
  count,
}: {
  draft: Draft;
  patch(value: Partial<Draft>): void;
  count: number;
}) {
  const [expanded, setExpanded] = useState(
    Object.keys(VIRAL_SHORT_DRAMA_TYPES).some((key) => draft.viralTypes[key] > 0),
  );
  const custom = draft.creationMode === "custom_script";
  const full = count >= 5;
  const leaf = (key: string, { name, description }: { name: string; description: string }) => {
    const n = draft.viralTypes[key] || 0;
    const setCount = (value: number) => patch({ viralTypes: { ...draft.viralTypes, [key]: value } });
    return (
      <div key={key} className="vv-type" title={description}>
        <label>
          <input type="checkbox" checked={n > 0} disabled={!n && full} onChange={() => setCount(n ? 0 : 1)} />
          {name}
        </label>
        {n > 0 && <Stepper name={name} count={n} min={0} full={full} setCount={setCount} />}
      </div>
    );
  };
  const dramaCount = Object.keys(VIRAL_SHORT_DRAMA_TYPES).reduce((n, key) => n + (draft.viralTypes[key] || 0), 0);
  return (
    <section>
      <h2>创作模式</h2>
      <div className="vv-row">
        <button aria-pressed={!custom} onClick={() => patch({ creationMode: "viral_type" })}>
          爆款类型
        </button>
        <button aria-pressed={custom} onClick={() => patch({ creationMode: "custom_script" })}>
          自定义脚本
        </button>
      </div>
      {custom ? (
        <>
          <textarea
            aria-label="自定义脚本"
            rows={5}
            maxLength={2000}
            value={draft.customScript}
            placeholder={"[开头钩子] 还在为收纳烦恼吗？\n[产品演示] 展示折叠动作与细节\n[行动号召] 点击查看商品"}
            onChange={(e) => patch({ customScript: e.target.value })}
          />
          <div className="vv-row">
            生成条数
            <Stepper
              name="生成条数"
              min={1}
              full={full}
              count={count}
              setCount={(customScriptCount) => patch({ customScriptCount })}
            />
          </div>
          {count > 1 && <small>每条将变化口播、镜头节奏与配乐。</small>}
        </>
      ) : (
        <div className="vv-types">
          {Object.entries(VIRAL_TYPES).map(([key, type]) =>
            key !== "short_drama" ? (
              leaf(key, type)
            ) : (
              <Fragment key={key}>
                <button
                  className="vv-drama"
                  title={type.description}
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {type.name} · {dramaCount} {expanded ? "▴" : "▾"}
                </button>
                {expanded && (
                  <div className="vv-types vv-subtypes">
                    {Object.entries(VIRAL_SHORT_DRAMA_TYPES).map(([k, t]) => leaf(k, t))}
                  </div>
                )}
              </Fragment>
            ),
          )}
        </div>
      )}
      {full && <small role="status">单次最多生成 5 条视频</small>}
    </section>
  );
}
