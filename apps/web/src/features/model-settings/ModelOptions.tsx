import { type FieldErrors } from "react-hook-form";
import {
  MODEL_CAPABILITIES, capabilityLabels, defaultImageOptions, defaultVideoOptions,
  type ChannelModel, type ImageOptions, type VideoOptions,
} from "@picagent/shared/model-settings";
import { Choice } from "../../components/Choice";
import { Field } from "../../components/Field";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { Checkbox } from "../../components/shadcn/checkbox";
import { Input } from "../../components/shadcn/input";
import { Label } from "../../components/shadcn/label";
import { Switch } from "../../components/shadcn/switch";
import { InfoTip } from "../../components/ui/InfoTip";

function splitList(text: string) {
  return text.trim().split(/[,，\s]+/).filter(Boolean);
}

function ImageFields({ value, errors, update }: {
  value: ImageOptions; errors?: FieldErrors<ImageOptions>; update(options: ImageOptions): void;
}) {
  return <div className="grid gap-3" role="group" aria-label="生图尺寸能力">
    <div className="flex gap-4">支持的分辨率档位
      {["1K", "2K", "4K"].map(size => <Label key={size}>
        <Checkbox checked={value.sizes.includes(size)} onCheckedChange={checked =>
          update({ ...value, sizes: checked ? [...value.sizes, size] : value.sizes.filter(item => item !== size) })} />{size}
      </Label>)}
    </div>
    {errors?.sizes && <p role="alert" className="text-destructive">请至少选择一个分辨率档位</p>}
    <Field label="支持的比例" error={errors?.aspectRatios && "请用逗号分隔有效比例，例如 1:1, 3:4"}>
      <Input defaultValue={value.aspectRatios.join(", ")} placeholder="1:1, 3:4" onChange={e => update({ ...value, aspectRatios: splitList(e.target.value) })} />
    </Field>
    <div className="grid grid-cols-2 gap-3">
      <div className="grid gap-1">
        <div className="flex items-center gap-1">尺寸模式
          <InfoTip label="尺寸换算说明" title="尺寸模式与费用边界" align="start"
            content={(value.sizeMode === "tier" ? "档位模式下，模型会尽量遵循比例。" : "像素模式下按比例和档位换算像素，请仅配置当前渠道支持的比例。") + "账号分组上限需自行确认，4K 出图更慢、费用更高。"} />
        </div>
        <Choice label="尺寸模式" value={value.sizeMode} options={[["tier", "档位（tier）"], ["pixels", "像素（pixels）"]]}
          onChange={sizeMode => update({ ...value, sizeMode })} />
      </div>
      <div className="grid gap-1">编辑出图质量
        <Choice label="编辑出图质量" value={value.quality ?? "default"} options={[["default", "默认（高）"], ["low", "低"], ["medium", "中"], ["high", "高"]]}
          onChange={quality => update({ ...value, quality: quality === "default" ? undefined : quality })} />
      </div>
    </div>
  </div>;
}

function VideoFields({ value, errors, update }: {
  value: VideoOptions; errors?: FieldErrors<VideoOptions>; update(options: VideoOptions): void;
}) {
  return <div className="grid gap-3" role="group" aria-label="视频规格能力">
    <strong>视频规格能力</strong>
    {([["durations", "时长（秒，逗号分隔）", "时长须为 1 到 30 的整数"], ["resolutions", "视频分辨率（逗号分隔）", "请填写有效分辨率，例如 720p"],
      ["aspectRatios", "画面比例（逗号分隔）", "请填写有效比例，例如 9:16"]] as const).map(([key, label, error]) =>
      <Field key={key} label={"支持的" + label} error={errors?.[key] && error}>
        <Input defaultValue={value[key].join(", ")} onChange={e => {
          const values = splitList(e.target.value);
          update({ ...value, [key]: key === "durations" ? values.map(Number) : values });
        }} />
      </Field>)}
    <div className="grid grid-cols-2 gap-3">
      {([["maxReferenceImages", "参考图上限", 30], ["maxReferenceVideos", "参考视频上限", 10]] as const).map(([key, label, max]) =>
        <Field key={key} label={label} error={errors?.[key] && "请填写 0 到 " + max + " 的整数"}>
          <Input type="number" min={0} max={max} defaultValue={value[key]} onChange={e => update({ ...value, [key]: e.target.valueAsNumber })} />
        </Field>)}
    </div>
    <Label><Switch checked={value.supportsAudioToggle} onCheckedChange={supportsAudioToggle => update({ ...value, supportsAudioToggle })} />支持音轨开关</Label>
    <div className="flex items-center gap-1">公网直链要求
      <InfoTip label="视频模型直链说明" title="视频模型的素材与音轨" align="start" content="MiniMax-H3 固定带声，参考图片可用 Base64，仅参考视频需要公网 HTTPS 直链。Seedance 支持音轨开关，参考图片和视频都需要公网 HTTPS 直链。" />
    </div>
    <Choice label="公网直链要求" value={value.requiresPublicMediaUrl}
      options={[["videos_only", "仅参考视频需公网 HTTPS"], ["all_media", "全部图片与视频均需公网 HTTPS"]]}
      onChange={requiresPublicMediaUrl => update({ ...value, requiresPublicMediaUrl })} />
  </div>;
}

export function ModelOptions({ model, errors, remove, update }: {
  model: ChannelModel; errors?: FieldErrors<ChannelModel>; remove(): void; update(model: ChannelModel): void;
}) {
  return <Card role="group" aria-label={model.id} className="grid-cols-1 gap-3 bg-background p-4">
    <div className="flex items-center justify-between gap-3">
      <strong className="wrap-anywhere">{model.id}</strong>
      <Button type="button" variant="ghost" className="shrink-0 text-destructive!" aria-label={"移除模型 " + model.id} onClick={remove}>移除</Button>
    </div>
    <div className="flex gap-5">
      {MODEL_CAPABILITIES.map(capability => <Label key={capability}>
        <Checkbox checked={model.capabilities.includes(capability)} onCheckedChange={checked => {
          const next = { ...model, capabilities: checked ? [...model.capabilities, capability] : model.capabilities.filter(item => item !== capability) };
          if (capability === "image") next.imageOptions = checked ? defaultImageOptions(model.id) : undefined;
          if (capability === "video") next.videoOptions = checked ? defaultVideoOptions(model.id) : undefined;
          update(next);
        }} />{capabilityLabels[capability]}
      </Label>)}
    </div>
    {errors?.capabilities && <p role="alert" className="text-destructive">请至少选择一种能力</p>}
    {model.capabilities.includes("image") && <ImageFields value={model.imageOptions ?? defaultImageOptions(model.id)}
      errors={errors?.imageOptions} update={imageOptions => update({ ...model, imageOptions })} />}
    {model.capabilities.includes("video") && <VideoFields value={model.videoOptions ?? defaultVideoOptions(model.id)}
      errors={errors?.videoOptions} update={videoOptions => update({ ...model, videoOptions })} />}
  </Card>;
}
