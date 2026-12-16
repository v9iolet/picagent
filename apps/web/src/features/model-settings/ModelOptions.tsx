import { MODEL_CAPABILITIES, capabilityLabels, type ChannelModel, type ModelCapability } from "@picagent/shared/model-settings";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { Checkbox } from "../../components/shadcn/checkbox";
import { Label } from "../../components/shadcn/label";

export function ModelOptions({ id, models, remove, toggle }: {
  id: string; models: ChannelModel[]; remove(): void; toggle(capability: ModelCapability, checked: boolean): void;
}) {
  return <Card role="group" aria-label={id} className="grid-cols-1 gap-3 bg-background p-4">
    <div className="flex items-center justify-between gap-3">
      <strong className="wrap-anywhere">{id}</strong>
      <Button type="button" variant="ghost" className="shrink-0 text-destructive!" aria-label={"移除模型 " + id} onClick={remove}>移除</Button>
    </div>
    <div className="flex gap-5">
      {MODEL_CAPABILITIES.map(capability => {
        const checked = models.some(model => model.capability === capability);
        return <Label key={capability}>
          <Checkbox checked={checked} disabled={checked && models.length === 1}
            onCheckedChange={next => toggle(capability, next === true)} />{capabilityLabels[capability]}
        </Label>;
      })}
    </div>
  </Card>;
}
