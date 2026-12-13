import { Link } from "@tanstack/react-router";
import { createTools, type CreateToolId } from "./tool-registry";
import { Icon } from "../../pages/shared";

export function CreateToolsNav({
  activeTool,
}: {
  activeTool: CreateToolId;
}) {
  return (
    <nav className="ss-tools" aria-label="创作功能">
      {createTools.map((tool) => (
        <Link
          key={tool.id}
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
