"use client";

import { clearTenantAuthCache, emailSchema, schemaResolver } from "../lib/auth-forms";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { z } from "zod";
import { Button } from "./Button";
import { FormInput } from "./Primitives";
import { apiFetch } from "../lib/api";

const REGISTER_FAILURE = "สมัครสมาชิกไม่สำเร็จ ตรวจสอบข้อมูลที่กรอกแล้วลองอีกครั้ง";

const registrationSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(12, "ใช้รหัสผ่านอย่างน้อย 12 ตัว")
    .regex(/[A-Z]/, "เพิ่มตัวพิมพ์ใหญ่ภาษาอังกฤษ (A-Z) อย่างน้อย 1 ตัว")
    .regex(/[a-z]/, "เพิ่มตัวพิมพ์เล็กภาษาอังกฤษ (a-z) อย่างน้อย 1 ตัว")
    .regex(/[0-9]/, "เพิ่มตัวเลข (0-9) อย่างน้อย 1 ตัว"),
  display_name: z.string().trim().min(1, "กรุณากรอกชื่อของคุณ"),
  organization_name: z.string().trim().min(1, "กรุณากรอกชื่อองค์กร")
});

type RegistrationValues = z.infer<typeof registrationSchema>;

export function useRegistrationForm(): UseFormReturn<RegistrationValues> {
  return useForm<RegistrationValues>({
    resolver: schemaResolver(registrationSchema),
    mode: "onBlur",
    reValidateMode: "onChange",
    defaultValues: {
      email: "",
      password: "",
      display_name: "",
      organization_name: ""
    }
  });
}

type RegistrationOptions = { onPendingChange?: (pending: boolean) => void; replaceOnSuccess?: boolean };

export function RegistrationForm(props: RegistrationOptions) {
  const form = useRegistrationForm();
  return <RegistrationFields form={form} {...props} />;
}

export function RegistrationFields({ form, onPendingChange, replaceOnSuccess }: RegistrationOptions & { form: UseFormReturn<RegistrationValues> }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const pending = form.formState.isSubmitting;

  useEffect(() => {
    onPendingChange?.(pending);
  }, [onPendingChange, pending]);

  async function register(values: RegistrationValues) {
    form.clearErrors("root.server");
    try {
      await apiFetch("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify(values)
      });
      clearTenantAuthCache(queryClient);
      if (replaceOnSuccess) router.replace("/farms");
      else router.push("/farms");
    } catch {
      form.setError("root.server", { type: "server", message: REGISTER_FAILURE });
    }
  }

  const serverError = form.formState.errors.root?.server?.message;

  return (
    <form className="as-auth-form" method="post" noValidate onSubmit={form.handleSubmit(register)}>
      <div className="as-registration-fields">
        <FormInput
          label="อีเมล"
          type="email"
          inputMode="email"
          autoComplete="email"
          aria-required="true"
          error={form.formState.errors.email?.message}
          disabled={pending}
          {...form.register("email")}
        />
        <FormInput
          label="รหัสผ่าน"
          type="password"
          autoComplete="new-password"
          aria-required="true"
          hint="ใช้อย่างน้อย 12 ตัว โดยมีตัวพิมพ์ใหญ่ (A-Z) ตัวพิมพ์เล็ก (a-z) และตัวเลข (0-9) อย่างละ 1 ตัวขึ้นไป"
          error={form.formState.errors.password?.message}
          disabled={pending}
          {...form.register("password")}
        />
        <FormInput
          label="ชื่อของคุณ"
          autoComplete="name"
          aria-required="true"
          error={form.formState.errors.display_name?.message}
          disabled={pending}
          {...form.register("display_name")}
        />
        <FormInput
          label="ชื่อองค์กร"
          autoComplete="organization"
          aria-required="true"
          hint="ตั้งชื่อเองได้ เช่น นาริมคลอง"
          error={form.formState.errors.organization_name?.message}
          disabled={pending}
          {...form.register("organization_name")}
        />
        {serverError ? (
          <p className="as-server-error" role="alert">
            {serverError}
          </p>
        ) : null}
      </div>
      <Button
        className="as-auth-submit"
        type="submit"
        size="lg"
        isLoading={pending}
        loadingLabel="กำลังสมัครสมาชิก…"
      >
        สมัครสมาชิก
      </Button>
      <p className="as-auth-note">
        ดูว่าเราเก็บข้อมูลอะไรบ้าง <Link href="/privacy" target="_blank" prefetch={false}>ข้อมูลของคุณ</Link>
      </p>
    </form>
  );
}
