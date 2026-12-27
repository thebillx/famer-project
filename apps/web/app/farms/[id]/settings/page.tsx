"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { AppShell } from "../../../../components/MapWorkspaceShell";
import { RecordSettings, type RecordValues } from "../../../../components/RecordSettings";
import { apiFetch } from "../../../../lib/api";
import type { Farm } from "../../../../lib/types";

export default function FarmSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const farm = useQuery({
    queryKey: ["farm", id],
    queryFn: ({ signal }) => apiFetch<Farm>(`/api/v1/farms/${id}`, { signal }),
    retry: false
  });
  return (
    <AppShell>
      <RecordSettings
        kind="พื้นที่"
        record={farm.data}
        loading={farm.isPending}
        loadError={farm.error}
        backHref={`/farms/${id}`}
        backLabel="กลับไปที่แผนที่แปลง"
        withProvince
        save={(values: RecordValues) => apiFetch<Farm>(`/api/v1/farms/${id}`, { method: "PATCH", body: JSON.stringify(values) })}
        remove={() => apiFetch<void>(`/api/v1/farms/${id}`, { method: "DELETE" })}
        afterDeleteHref="/farms"
      />
    </AppShell>
  );
}
