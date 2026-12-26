"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { AppShell } from "../../../../components/MapWorkspaceShell";
import { RecordSettings, type RecordValues } from "../../../../components/RecordSettings";
import { apiFetch } from "../../../../lib/api";
import type { FieldBoundary } from "../../../../lib/types";

export default function FieldSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const field = useQuery({
    // Under the "field" root, so signing in as another account clears it with the other tenant data.
    queryKey: ["field", "settings", id],
    queryFn: ({ signal }) => apiFetch<FieldBoundary>(`/api/v1/fields/${id}`, { signal }),
    retry: false
  });
  return (
    <AppShell>
      <RecordSettings
        kind="แปลง"
        record={field.data}
        loading={field.isPending}
        loadError={field.error}
        backHref={`/fields/${id}`}
        backLabel="กลับไปที่แปลง"
        save={(values: RecordValues) => apiFetch<FieldBoundary>(`/api/v1/fields/${id}`, { method: "PATCH", body: JSON.stringify({ name: values.name }) })}
        remove={() => apiFetch<void>(`/api/v1/fields/${id}`, { method: "DELETE" })}
        afterDeleteHref={field.data ? `/farms/${field.data.farm_id}` : "/farms"}
      />
    </AppShell>
  );
}
