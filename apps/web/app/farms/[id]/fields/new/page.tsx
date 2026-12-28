import { redirect } from "next/navigation";

/** Drawing and naming share one page; old links open it with this area chosen. */
export default async function NewFieldRedirect({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/farms/new?farm=${encodeURIComponent((await params).id)}`);
}
