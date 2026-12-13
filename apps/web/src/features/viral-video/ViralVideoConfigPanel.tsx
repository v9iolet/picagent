import { useGuestPreview } from "../../components/GuestPreviewEmptyState";
import { ModelSettingsMessage } from "../../pages/shared";
import { useOptionalAuth } from "../../context/AuthContext";
import { useState } from "react";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import {
  parseViralPlatformRatio,
  validateViralVideoForm,
  VIRAL_LANGUAGES,
  VIRAL_MARKETS,
  VIRAL_MARKET_DEFAULT_LANGUAGE,
  VIRAL_PLATFORM_RATIOS,
} from "@picagent/shared/viral-video";
import type { CreatorMarket } from "@picagent/shared/viral-video-creators";
import { ProductCardPickerModal } from "../../components/product-card-picker/ProductCardPickerModal";
import { SelectedProductCardBar } from "../../components/product-card-picker/SelectedProductCardBar";
import { toSelectedProductCardSummary } from "../../components/product-card-picker/types";
import { useModelSettings } from "../../context/AppConfigContext";
import { viralVideoApi } from "../../api/viral-video";
import { CreatorSelectorSection } from "./creators/CreatorSelectorSection";
import { HookReferenceField } from "./hooks/HookReferenceField";
import { CreationMode } from "./CreationMode";
import { cacheOriginals, encodeOriginals, ProductOriginals } from "./ProductOriginals";
import { useVideoDraftStore, type Draft } from "./viral-video-draft-store";

interface Props {
  draft: Draft;
  patch(value: Partial<Draft>): void;
  busy: string;
  perform(label: string, action: () => Promise<void>): void;
  storageEnabled?: boolean;
  healthRetry?: () => void;
  notice: string;
  openLibrary(): void;
  preferences(): void;
  submit(input: Parameters<typeof viralVideoApi.start>[0]): Promise<void>;
}

export function ViralVideoConfigPanel({
  draft,
  patch,
  busy,
  perform,
  storageEnabled,
  notice,
  healthRetry,
  openLibrary,
  preferences,
  submit,
}: Props) {
  const { guest, allowAction } = useGuestPreview();
  const store = useVideoDraftStore();
  const auth = useOptionalAuth();
  const { modelSettings, loading, error } = useModelSettings();
  const ref = modelSettings?.preferences.video;
  const model = modelSettings?.channels
    .find((c) => c.id === ref?.channelId)
    ?.models.find((m) => m.id === ref?.modelId);
  const options = model ? model.videoOptions ?? defaultVideoOptions(model.id)
    : { ...defaultVideoOptions(""), resolutions: ["720p", "1080p"] };
  const ratios = Object.entries(VIRAL_PLATFORM_RATIOS).filter(([key]) =>
    options.aspectRatios.includes(parseViralPlatformRatio(key)!.aspectRatio),
  );
  const platformRatio = ratios.some(([key]) => key === draft.platformRatio)
    ? draft.platformRatio
    : (ratios[0]?.[0] ?? "");
  const durations = options.durations.filter((n) => !/^minimax-h3/i.test(model?.id ?? "") || n <= 15);
  const durationSeconds = durations.includes(draft.durationSeconds)
    ? draft.durationSeconds
    : [...durations].sort((a, b) => Math.abs(a - 10) - Math.abs(b - 10))[0];
  const resolution = options.resolutions.includes(draft.resolution)
    ? draft.resolution
    : options.resolutions[0];
  const { market, language, sellingPoints, creationMode, viralTypes, customScript, customScriptCount } =
    draft;
  const count =
    creationMode === "custom_script"
      ? customScriptCount
      : Object.values(viralTypes).reduce((a, b) => a + b, 0);
  const form = {
    market,
    language,
    sellingPoints,
    creationMode,
    viralTypes,
    customScript,
    customScriptCount,
    platformRatio,
    durationSeconds,
    resolution,
    productImageCount: draft.images.length,
    productCardId: draft.card?.cardId,
  };
  const hookVideo = Boolean(draft.hook?.videoPreviewUrl);
  function submitReason() {
    if (busy) return busy;
    if (guest) return "";
    if (loading) return "正在读取模型设置…";
    if (error) return "读取模型设置失败";
    if (!model) return "请先配置默认视频模型";
    if (!durations.length) return "当前视频模型未配置可用时长";
    if (!modelSettings?.preferences.vision) return "请先配置默认视觉模型";
    if (storageEnabled === undefined) return "正在确认公网存储配置…";
    if (!storageEnabled && options.requiresPublicMediaUrl === "all_media") {
      return "当前视频模型需要公网 HTTPS 直链，请配置公网存储。";
    }
    if (draft.hook?.videoSourceKind === "upload" && hookVideo && !storageEnabled) {
      return "所选钩子需要公网 HTTPS 直链，请更换钩子或配置公网存储。";
    }
    if (draft.images.length + Number(Boolean(draft.creator)) > options.maxReferenceImages) {
      return "商品原图与达人图片超过当前模型的参考图上限";
    }
    if (hookVideo && options.maxReferenceVideos < 1) return "当前模型不支持参考视频，请移除所选钩子";
    return validateViralVideoForm(form, options)[0];
  }
  const reason = submitReason();
  const [picker, setPicker] = useState(false);
  const title = draft.card ? "补充卖点 & 本次视频要求（选填）" : "商品卖点 & 视频要求（必填）";
  return (
    <aside className="ss-panel" aria-label="爆款视频配置">
      <fieldset className="ss-scroll" disabled={Boolean(busy)}>
        <h1>爆款视频</h1>
        {(!auth?.authEnabled || auth.authenticated) && !loading && !model && (
          <p className="vv-banner">
            请先配置默认视频模型。{" "}
            <a
              href="/settings/preferences"
              onClick={(e) => {
                e.preventDefault();
                preferences();
              }}
            >
              前往偏好设置
            </a>
          </p>
        )}
        <ProductOriginals
          images={draft.images}
          busy={Boolean(busy)}
          change={(images) => patch({ images })}
          upload={(files) =>
            perform("正在上传原图…", async () =>
              patch({ images: [...draft.images, ...(await cacheOriginals(store, files, draft.images.length))] }),
            )
          }
        />
        <section>
          <h2>投放设置</h2>
          <div className="ss-fields">
            <label>
              目标市场
              <select
                aria-label="目标市场"
                value={market}
                onChange={(e) => {
                  const market = e.target.value as CreatorMarket;
                  patch({
                    market,
                    language: draft.languageLocked ? language : VIRAL_MARKET_DEFAULT_LANGUAGE[market],
                  });
                }}
              >
                {Object.entries(VIRAL_MARKETS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              视频语言
              <select
                aria-label="视频语言"
                value={language}
                onChange={(e) => patch({ language: e.target.value, languageLocked: true })}
              >
                {Object.entries(VIRAL_LANGUAGES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              平台与比例
              <select
                aria-label="平台与比例"
                value={platformRatio}
                onChange={(e) => patch({ platformRatio: e.target.value })}
              >
                {ratios.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label} · {parseViralPlatformRatio(key)!.aspectRatio}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
        <section>
          <h2>视频时长</h2>
          <div className="vv-row">
            {durations.map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={n === durationSeconds}
                onClick={() => patch({ durationSeconds: n })}
              >
                {n}s
              </button>
            ))}
          </div>
          <small>生成通常需要几分钟，较长的视频耗时更久。</small>
          <h2>分辨率</h2>
          {options.resolutions.length === 1 ? (
            <span>
              {resolution}
              {model && /^minimax-h3/i.test(model.id) && " · 原生音画同步"}
            </span>
          ) : (
            <div className="vv-row">
              {options.resolutions.map((r) => (
                <button
                  type="button"
                  key={r}
                  aria-pressed={resolution === r}
                  onClick={() => patch({ resolution: r })}
                >
                  {r}
                </button>
              ))}
            </div>
          )}
          <label className="vv-switch">
            <input
              type="checkbox"
              checked={draft.needPostCopy}
              onChange={(e) => patch({ needPostCopy: e.target.checked })}
            />
            同步生成社媒发布文案
          </label>
        </section>
        <section>
          <h2>
            商品信息卡 <small>选填</small>
          </h2>
          {draft.card ? (
            <SelectedProductCardBar
              card={draft.card}
              onRemove={() => patch({ card: null, undoText: null })}
              onChangeCard={() => setPicker(true)}
            />
          ) : (
            <button type="button" className="pcp-trigger-btn" onClick={() => setPicker(true)}>
              选择商品信息卡（选填）
            </button>
          )}
          <h2>
            <label htmlFor="vv-selling">{title}</label>
          </h2>
          {(draft.card || guest) && (
            <>
              <button
                type="button"
                disabled={!guest && !draft.images.length}
                onClick={() =>
                  allowAction() && perform("AI 帮写中…", async () => {
                    const { suggestion } = await viralVideoApi.aiWrite({
                      productCardId: draft.card!.cardId,
                      draftText: sellingPoints,
                      market,
                      language,
                      platformRatio: platformRatio || undefined,
                      images: await encodeOriginals(store, draft.images),
                    });
                    patch({ sellingPoints: suggestion, undoText: sellingPoints });
                  })
                }
              >
                AI 帮写
              </button>
              {!draft.images.length && <small> 请先上传商品原图</small>}
            </>
          )}
          <textarea
            id="vv-selling"
            rows={4}
            maxLength={1000}
            value={sellingPoints}
            placeholder={
              draft.card
                ? "商品事实将从信息卡带入，可补充本次镜头重点"
                : "填写商品名称、核心卖点、使用场景、动态演示点与宣传禁忌"
            }
            onChange={(e) => patch({ sellingPoints: e.target.value })}
          />
          {draft.undoText !== null && (
            <button type="button" onClick={() => patch({ sellingPoints: draft.undoText!, undoText: null })}>
              撤销帮写
            </button>
          )}
        </section>
        <CreationMode draft={draft} patch={patch} count={count} />
        <HookReferenceField
          value={draft.hook}
          onChange={(hook) => patch({ hook })}
          onOpenLibrary={openLibrary}
        />
        <CreatorSelectorSection
          market={market}
          selected={draft.creator}
          onChange={(creator) => patch({ creator })}
        />
      </fieldset>
      <ProductCardPickerModal
        open={picker}
        onClose={() => setPicker(false)}
        selectedCardId={draft.card?.cardId ?? null}
        onConfirm={(card) => patch({ card: toSelectedProductCardSummary(card), undoText: null })}
      />
      <footer>
        {model && (
          <small>
            {model.id} · {resolution}
          </small>
        )}
        {notice && <p role="alert"><ModelSettingsMessage message={notice} /></p>}
        {healthRetry ? (
          <p role="alert">
            读取公网存储配置失败{" "}
            <button type="button" onClick={healthRetry}>
              重新检查存储
            </button>
          </p>
        ) : (
          reason && <p role="status">{reason}</p>
        )}
        <button
          type="button"
          className="ss-primary"
          disabled={Boolean(reason)}
          onClick={() =>
            allowAction() && perform("正在提交…", async () =>
              submit({
                ...form,
                needPostCopy: draft.needPostCopy,
                hookId: draft.hook?.id,
                creatorId: draft.creator?.id,
                images: await encodeOriginals(store, draft.images),
              }),
            )
          }
        >
          生成 {count} 条爆款视频{durationSeconds ? "（" + durationSeconds + "s）" : ""}
        </button>
      </footer>
    </aside>
  );
}
