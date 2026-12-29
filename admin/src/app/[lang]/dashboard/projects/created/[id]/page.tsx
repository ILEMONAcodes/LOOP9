import { ProjectCreatedView } from "../ProjectCreatedView";

/** Post-creation screen: "Share QR code" for the new project + "Go home". */
export default async function ProjectCreatedPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProjectCreatedView projectId={id} />;
}
