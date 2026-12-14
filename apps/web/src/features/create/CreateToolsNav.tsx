import { Link } from "@tanstack/react-router";
import { createTools, type CreateToolId } from "./tool-registry";
import { Icon } from "../../pages/shared";

export function CreateToolsNav({
  activeTool,
}: {
  activeTool: CreateToolId;
}) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-0 border-r border-solid border-border bg-card p-1.5 lg:flex-col lg:pt-3" aria-label="创作功能">
      {createTools.map((tool) => (
        <Link
          key={tool.id}
          className="grid flex-1 justify-items-center gap-1 whitespace-nowrap rounded-lg py-2.5 text-[10px] font-medium text-muted-foreground! hover:bg-muted aria-[current=page]:bg-primary aria-[current=page]:text-white! lg:flex-none [&_svg]:size-5"
          to={tool.path}
          aria-current={tool.id === activeTool ? "page" : undefined}
        >
          <Icon name={tool.icon} />
          {tool.label}
        </Link>
      ))}
    </nav>
  );
}
