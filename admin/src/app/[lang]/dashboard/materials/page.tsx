import { apiFetchOrLogin } from "@/lib/api/server";
import type { MaterialConsumption, MaterialRow, ProjectRow, UserRow } from "@/lib/api/types";
import { MaterialsView } from "./MaterialsView";

export default async function MaterialsPage() {
  const [materials, archived, consumption, projects, users] = await Promise.all([
    apiFetchOrLogin<MaterialRow[]>("/materials"),
    apiFetchOrLogin<MaterialRow[]>("/materials", { query: { archived: true } }),
    apiFetchOrLogin<MaterialConsumption[]>("/materials/consumption"),
    apiFetchOrLogin<ProjectRow[]>("/projects"),
    apiFetchOrLogin<UserRow[]>("/users"),
  ]);

  return (
    <MaterialsView
      materials={materials}
      archived={archived}
      consumption={consumption}
      projects={Object.fromEntries(projects.map((p) => [p.id, p.name]))}
      users={Object.fromEntries(users.map((u) => [u.id, `${u.first_name} ${u.last_name}`]))}
    />
  );
}
