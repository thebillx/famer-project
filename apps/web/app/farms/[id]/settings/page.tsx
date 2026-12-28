import { redirect } from "next/navigation";

/** Editing an area is now a box on the main page; old links still open it. */
export default async function AreaSettingsRedirect({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/farms/${encodeURIComponent((await params).id)}?edit=area`);
}
