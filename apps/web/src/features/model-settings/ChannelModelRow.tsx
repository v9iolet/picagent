import { useId } from "react";
import { Cpu, Trash2 } from "lucide-react";
import {
  MODEL_PROTOCOLS, capabilityLabels, inferModelProtocol, isModelProtocolFor, modelProtocols,
  type ChannelModel, type ModelCapability, type ModelProtocol,
} from "@picagent/shared/model-settings";
import { Button } from "../../components/shadcn/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/shadcn/select";
import { cn } from "../../lib/utils";

const protocolLabels: Record<ModelProtocol, string> = {
  "openai-chat": "OpenAI Chat",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages",
  "gemini-generate-content": "Gemini generateContent",
  "openai-images": "OpenAI Images",
  "dashscope-images": "DashScope Images",
  "async-image-task": "异步生图任务",
  "openai-videos": "OpenAI Videos",
  "grok-videos": "Grok Videos",
  "volcengine-ark": "火山方舟",
};

export function ChannelModelRow({ model, used, baseUrl, change, remove }: {
  model: ChannelModel; used: ReadonlySet<ModelCapability>; baseUrl: string;
  change(next: ChannelModel): void; remove(): void;
}) {
  const group = useId();
  const protocols = MODEL_PROTOCOLS.filter(protocol => isModelProtocolFor(protocol, model.capability));
  return <div role="group" aria-label={model.id + " · " + capabilityLabels[model.capability]}
    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-solid border-border p-2 pl-3 md:grid-cols-[minmax(0,1fr)_14rem_auto_auto] md:gap-3">
    <div className="flex min-w-0 items-center gap-2">
      <Cpu className="size-4 shrink-0 text-muted-foreground" />
      <strong className="truncate text-sm" title={model.id}>{model.id}</strong>
    </div>
    <Select value={model.protocol} onValueChange={value => {
      const protocol = protocols.find(item => item === value);
      if (protocol && !modelProtocols[protocol].reserved) change({ ...model, protocol });
    }}>
      <SelectTrigger aria-label="协议" className="min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
      <SelectContent>
        {protocols.map(protocol => <SelectItem key={protocol} value={protocol} disabled={modelProtocols[protocol].reserved}>
          {protocolLabels[protocol]}{modelProtocols[protocol].reserved && "（未接通）"}
        </SelectItem>)}
      </SelectContent>
    </Select>
    <div role="radiogroup" aria-label="能力" className="flex w-fit rounded-md bg-muted p-0.5">
      {(["image", "video", "vision"] as const).map(capability => {
        const checked = model.capability === capability;
        const disabled = !checked && used.has(capability);
        return <label key={capability} title={disabled ? "此模型已添加该能力" : undefined}
          className={cn("relative rounded-sm px-2.5 py-1 text-sm whitespace-nowrap has-focus-visible:ring-2 has-focus-visible:ring-ring",
            checked ? "bg-card font-medium shadow-sm" : "text-muted-foreground",
            disabled ? "opacity-40" : "hover:text-foreground")}>
          <input type="radio" name={group} value={capability} checked={checked} disabled={disabled}
            className="absolute inset-0 size-full cursor-pointer appearance-none rounded-sm disabled:cursor-not-allowed"
            onChange={() => change({ id: model.id, capability, protocol: inferModelProtocol(model.id, capability, baseUrl) })} />
          {capabilityLabels[capability]}
        </label>;
      })}
    </div>
    <Button type="button" variant="ghost" className="justify-self-end px-2 text-destructive!" onClick={remove}>
      <Trash2 />移除
    </Button>
  </div>;
}
