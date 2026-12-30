import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError } from "./api";
import { noteSignedIn } from "./signedIn";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);

/** Every cached query that holds one account's data. All of them go when its session ends. */
const TENANT_QUERY_ROOTS = new Set([
  "current-user",
  "farms",
  "farm",
  "fields",
  "field",
  "organizations",
  "organization-members",
  "satellite-latest",
  "observations",
  "observation-analysis",
  "farm-inspection-overview",
  "field-change"
]);

export function isTerminalAuthError(error: unknown): error is ApiError {
  return error instanceof ApiError && AUTH_FAILURES.has(error.code);
}

function purge(queryClient: QueryClient) {
  const predicate = (query: { queryKey: readonly unknown[] }) => TENANT_QUERY_ROOTS.has(String(query.queryKey[0]));
  void queryClient.cancelQueries({ predicate });
  queryClient.removeQueries({ predicate });
}

export function usePurgeOnTerminalAuth(terminalAuth: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!terminalAuth) return;
    noteSignedIn(false);
    purge(queryClient);
  }, [queryClient, terminalAuth]);
}
