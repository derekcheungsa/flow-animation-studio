import { createFileRoute, Navigate } from "@tanstack/react-router";
import { getTemplate } from "@/lib/flowchart/templates";

export const Route = createFileRoute("/templates/$slug")({
  component: TemplateRemix,
});

function TemplateRemix() {
  const { slug } = Route.useParams();
  const tpl = getTemplate(slug);
  if (!tpl) return <Navigate to="/" />;
  return <Navigate to="/create" search={{ template: slug }} />;
}
