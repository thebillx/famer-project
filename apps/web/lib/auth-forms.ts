import type { QueryClient } from "@tanstack/react-query";
import type { FieldError, FieldErrors, FieldValues, Resolver } from "react-hook-form";
import { z } from "zod";

const TENANT_QUERY_ROOTS = new Set([
  "current-user",
  "organizations",
  "organization-members",
  "farms",
  "farm",
  "fields",
  "field",
  "satellite-latest",
  "observations",
  "field-change"
]);

export const emailSchema = z.string().trim().min(1, "กรุณากรอกอีเมล").email("กรุณากรอกอีเมลให้ถูกต้อง");

export function clearTenantAuthCache(queryClient: QueryClient) {
  const isTenantQuery = (query: { queryKey: readonly unknown[] }) =>
    typeof query.queryKey[0] === "string" && TENANT_QUERY_ROOTS.has(query.queryKey[0]);
  queryClient.removeQueries({ predicate: isTenantQuery });
}

export function schemaResolver<T extends FieldValues>(schema: z.ZodType<T>): Resolver<T> {
  return async (values) => {
    const result = schema.safeParse(values);
    if (result.success) return { values: result.data, errors: {} };

    const errors: FieldErrors<T> = {};
    for (const issue of result.error.issues) {
      const fieldName = String(issue.path[0] ?? "");
      const fieldErrors = errors as Record<string, FieldError | undefined>;
      if (fieldName && !fieldErrors[fieldName]) {
        fieldErrors[fieldName] = { type: issue.code, message: issue.message };
      }
    }
    return { values: {} as T, errors };
  };
}
