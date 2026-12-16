import * as z from "zod";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { Plus, Search, X } from "lucide-react";
import { MODEL_CAPABILITIES, capabilityLabels, type ModelCapability, type ModelChannel, type ModelChannelInput, type ModelPreferences, type ModelSettingsView } from "@picagent/shared/model-settings";
import { modelChannelSchema, modelPreferencesSchema } from "@picagent/shared/model-settings-schemas";
import { modelSettingsApi } from "../api/model-settings";
import { AppShell } from "../components/AppShell";
import { Choice } from "../components/Choice";
import { ConfirmAction } from "../components/ConfirmAction";
import { Field } from "../components/Field";
import { useGuestPreview, GuestPreviewEmptyState } from "../components/GuestPreviewEmptyState";
import { Badge } from "../components/shadcn/badge";
import { Button } from "../components/shadcn/button";
import { Card } from "../components/shadcn/card";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle } from "../components/shadcn/dialog";
import { Input } from "../components/shadcn/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/shadcn/tabs";
import { InfoTip } from "../components/ui/InfoTip";
import { useModelSettings } from "../context/AppConfigContext";
import { ChannelModelPicker } from "../features/model-settings/ChannelModelPicker";
import { ChannelModelRow } from "../features/model-settings/ChannelModelRow";
import { useZodForm } from "../lib/form";

const descriptions = {
  image: "用于白底精修、套图与 A+ 详情出图、创作板生图和图片编辑。",
  vision: "用于商品建档、套图与 A+ 详情规划、AI 帮写、爆品图复刻和 OCR。",
  video: "用于爆款视频生成等动态素材异步渲染。",
};

function ChannelDialog({ channel, close, saved }: { channel: ModelChannel | null; close(): void; saved(settings: ModelSettingsView): void }) {
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const schema = channel?.hasApiKey
    ? modelChannelSchema.refine(data => data.apiKey || data.baseUrl === channel.baseUrl,
      { path: ["apiKey"], error: "INVALID_MODEL_CHANNEL_KEY" })
    : modelChannelSchema.extend({
      apiKey: modelChannelSchema.shape.apiKey.refine(Boolean, "INVALID_MODEL_CHANNEL_KEY"),
    });
  const form = useZodForm(z.preprocess((input: ModelChannelInput) => input, schema), {
    mode: "onTouched",
    defaultValues: { name: channel?.name ?? "", baseUrl: channel?.baseUrl ?? "", apiKey: "", models: channel?.models ?? [] },
    messages: { apiKey: "新增渠道或变更接口地址时需填写有效的 API Key，请使用可打印的英文字符且不含空格" },
  });
  const save = useMutation({ gcTime: 0, mutationFn: (input: ModelChannelInput) => modelSettingsApi.saveChannel(input, channel?.id), onSuccess: saved });
  const models = form.watch("models");
  const baseUrl = form.watch("baseUrl");
  const used = new Map<string, Set<ModelCapability>>();
  for (const { id, capability } of models) {
    const capabilities = used.get(id) ?? new Set<ModelCapability>();
    used.set(id, capabilities.add(capability));
  }
  const query = search.trim().toLowerCase();
  const visible = models.filter(model => model.id.toLowerCase().includes(query));
  const { errors } = form.formState;
  const setModels = (next: ModelChannelInput["models"]) => form.setValue("models", next, { shouldDirty: true, shouldValidate: !!errors.models });
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) close(); }}>
    <DialogContent aria-describedby={undefined} className="w-[min(840px,94vw)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
      <header className="flex items-center justify-between">
        <DialogTitle className="text-lg">{channel ? "编辑渠道" : "新增渠道"}</DialogTitle>
        <DialogClose asChild><Button variant="ghost" size="icon" disabled={save.isPending} aria-label="关闭"><X /></Button></DialogClose>
      </header>
      <form className="flex min-h-0 flex-col gap-4" noValidate onSubmit={form.handleSubmit(data => save.mutate(data))}>
        <div className="flex min-h-0 flex-col overflow-auto p-1">
          <div className="grid shrink-0 gap-x-4 sm:grid-cols-[2fr_3fr]">
            <Field label="渠道名称" error={errors.name?.message}><Input {...form.register("name")} placeholder="例如：团队生图网关" /></Field>
            <Field label="接口地址" error={errors.baseUrl?.message}>
              <Input {...form.register("baseUrl")} type="url" placeholder="https://api.example.com/v1" />
            </Field>
          </div>
          <Field label="API Key" error={errors.apiKey?.message}>
            <Input {...form.register("apiKey")} type="password" autoComplete="new-password" spellCheck={false}
              placeholder={channel?.hasApiKey ? "已配置。接口地址不变时留空可保留原密钥。" : "请输入 API Key"} />
          </Field>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-solid border-border pt-3">
            <strong>渠道模型</strong><span className="mr-auto text-sm text-muted-foreground">{models.length}</span>
            {(models.length >= 5 || search) && <div className="relative w-48">
              <Search className="absolute top-2 left-2 size-4 text-muted-foreground" />
              <Input type="search" className="pl-8" aria-label="搜索渠道模型" placeholder="搜索模型" value={search}
                onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
            </div>}
            <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setPicker(true)}><Plus />添加模型</Button>
          </div>
          {errors.models?.message && <p role="alert" className="text-destructive">{errors.models.message}</p>}
          <div className="mt-2 grid min-h-14 grid-cols-1 gap-2 overflow-y-auto">
            {visible.map((model, index) => <ChannelModelRow key={`${index}:${model.id}`} model={model}
              used={used.get(model.id)!} baseUrl={baseUrl}
              change={next => setModels(models.map(item => item === model ? next : item))}
              remove={() => setModels(models.filter(item => item !== model))} />)}
            {!visible.length && <p role="status" className="py-4 text-center text-sm text-muted-foreground">
              {query ? "没有匹配的模型。" : "可手动添加模型，或从渠道拉取模型列表。"}
            </p>}
          </div>
        </div>
        {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline" disabled={save.isPending}>取消</Button></DialogClose>
          <Button disabled={save.isPending}>{save.isPending ? "保存中…" : "保存渠道"}</Button>
        </DialogFooter>
      </form>
      {picker && <ChannelModelPicker existing={used}
        connection={{ baseUrl, apiKey: form.getValues("apiKey"), channelId: channel?.id }}
        close={() => setPicker(false)} add={rows => {
          setModels([...models, ...rows]);
          setSearch("");
          setPicker(false);
        }} />}
    </DialogContent>
  </Dialog>;
}

function Preferences({ settings, saved }: { settings: ModelSettingsView; saved(settings: ModelSettingsView): void }) {
  const form = useZodForm(modelPreferencesSchema, { defaultValues: settings.preferences });
  const save = useMutation({ mutationFn: modelSettingsApi.savePreferences, onSuccess: saved });
  const { dirtyFields, isDirty } = form.formState;
  return <Card className="p-6">
    <h2 className="text-lg">默认模型</h2>
    <form className="grid grid-cols-1 gap-6" onSubmit={form.handleSubmit(values => {
      const patch: Partial<ModelPreferences> = {};
      for (const key of MODEL_CAPABILITIES) if (dirtyFields[key]) patch[key] = values[key] ?? null;
      save.mutate(patch);
    })}>
      {MODEL_CAPABILITIES.map(capability => {
        const label = "默认" + capabilityLabels[capability] + "模型";
        const current = form.watch(capability);
        const choices = settings.channels.flatMap(channel => channel.models.filter(model => model.capability === capability)
          .map(model => ({ ref: { channelId: channel.id, modelId: model.id }, text: channel.name + " · " + model.id })));
        const index = choices.findIndex(({ ref }) => ref.channelId === current?.channelId && ref.modelId === current.modelId);
        return <div key={capability} className="grid grid-cols-2 items-center gap-8">
          <div><strong>{label}</strong><p className="mt-1 text-muted-foreground">{descriptions[capability]}</p></div>
          <Choice label={label} disabled={save.isPending} value={String(index)}
            options={[["-1", "未设置"], ...choices.map(({ text }, i) => [String(i), text] as const)]}
            onChange={value => form.setValue(capability, choices[Number(value)]?.ref ?? null, { shouldDirty: true })} />
        </div>;
      })}
      {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
      <Button className="justify-self-end" disabled={!isDirty || save.isPending}>{save.isPending ? "保存中…" : "保存偏好"}</Button>
    </form>
  </Card>;
}

export function ModelSettingsPage({ preferences }: { preferences: boolean }) {
  const { guest, allowAction } = useGuestPreview();
  const { modelSettings: settings, error, refreshModelSettings } = useModelSettings();
  const [editing, setEditing] = useState<ModelChannel | null>();
  const [deleting, setDeleting] = useState<ModelChannel>();
  const [notice, setNotice] = useState("");
  function saved(next: ModelSettingsView, message: string) {
    void refreshModelSettings(next);
    setNotice(message);
    setEditing(undefined);
    setDeleting(undefined);
  }
  const remove = useMutation({ mutationFn: modelSettingsApi.removeChannel, onSuccess: next => saved(next, "渠道已删除") });
  const tab = preferences ? "preferences" : "channels";
  return <AppShell activeNav="settings" crumbs={[{ label: "配置", to: "/settings" }, { label: preferences ? "偏好设置" : "模型渠道" }]}
    statusText={error ? "配置加载异常" : "配置已同步"} statusTone={error ? "error" : "pass"}>
    <main className="mx-auto grid max-w-[1040px] grid-cols-1 gap-5 p-8" aria-label="配置">
      <h1 className="text-2xl">配置</h1>
      <Tabs value={tab} activationMode="manual" className="gap-5">
        <TabsList aria-label="配置页签">
          <TabsTrigger asChild value="channels"><Link to="/settings">渠道</Link></TabsTrigger>
          <TabsTrigger asChild value="preferences"><Link to="/settings/preferences">偏好设置</Link></TabsTrigger>
        </TabsList>
        {notice && <p role="status" className="text-emerald-800">{notice}</p>}
        {error && <p role="alert" className="text-destructive">{error.message} <Button variant="outline" onClick={() => void refreshModelSettings()}>重试</Button></p>}
        <TabsContent value={tab}>
          {guest ? <>
            {!preferences && <Button onClick={allowAction}>新增渠道</Button>}
            <GuestPreviewEmptyState variant="page" name="专属模型配置" description="模型渠道和默认模型偏好由各账号独立管理。" />
          </> : !settings ? !error && <p role="status">正在读取配置…</p> :
            preferences ? <Preferences key={JSON.stringify(settings.preferences)} settings={settings} saved={next => saved(next, "偏好设置已保存")} /> :
            <section className="grid gap-4" aria-labelledby="channels-title">
              <header className="flex items-center gap-2">
                <h2 id="channels-title" className="text-lg">模型渠道</h2>
                <InfoTip label="模型渠道说明" title="当前账号的模型渠道" align="start" content="这些模型渠道仅供当前账号使用。新增渠道后可在「偏好设置」中选择默认模型。" />
                <Button className="ml-auto" onClick={() => { setNotice(""); setEditing(null); }}>新增渠道</Button>
              </header>
              {settings.channels.length ? settings.channels.map(channel =>
                <Card key={channel.id} className="flex items-center gap-3 px-5">
                  <div className="mr-auto grid min-w-0 gap-2 wrap-anywhere">
                    <h3 className="text-base">{channel.name}</h3>
                    <p className="text-muted-foreground">{channel.baseUrl}</p>
                    <div className="flex flex-wrap gap-2">
                      <Badge variant="outline">{new Set(channel.models.map(model => model.id)).size} 个模型</Badge>
                      <Badge variant={channel.hasApiKey ? "success" : "warning"}>API Key {channel.hasApiKey ? "已配置" : "未配置"}</Badge>
                    </div>
                  </div>
                  <Button variant="outline" aria-label={"编辑 " + channel.name} onClick={() => { setNotice(""); setEditing(channel); }}>编辑</Button>
                  <Button variant="outline" className="text-destructive!" aria-label={"删除 " + channel.name}
                    onClick={() => { remove.reset(); setNotice(""); setDeleting(channel); }}>删除</Button>
                </Card>) : <Card className="p-12 text-center text-muted-foreground">暂无渠道。新增渠道后可在偏好设置中选择默认模型。</Card>}
            </section>}
        </TabsContent>
      </Tabs>
    </main>
    {editing !== undefined && <ChannelDialog channel={editing} close={() => setEditing(undefined)} saved={next => saved(next, "渠道已保存")} />}
    {deleting && <ConfirmAction title={"删除渠道「" + deleting.name + "」？"} description="删除后将无法再通过这个渠道调用模型。"
      confirmLabel="确认删除" busy={remove.isPending} onConfirm={() => remove.mutate(deleting.id)} onCancel={() => setDeleting(undefined)}>
      {remove.error && <p role="alert" className="text-destructive">{remove.error.message}</p>}
    </ConfirmAction>}
  </AppShell>;
}
