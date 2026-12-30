"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { clearTenantAuthCache, emailSchema, schemaResolver } from "../../lib/auth-forms";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "../../components/Button";
import { AgriScopeWordmark } from "../../components/AgriScopeWordmark";
import { FormInput } from "../../components/Primitives";
import {
  RegistrationFields,
  useRegistrationForm
} from "../../components/RegistrationForm";
import { apiFetch, notYourTyping } from "../../lib/api";
import { noteSignedIn } from "../../lib/signedIn";

const LOGIN_FAILURE = "เข้าสู่ระบบไม่สำเร็จ ตรวจสอบอีเมลและรหัสผ่านแล้วลองอีกครั้ง";

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "กรุณากรอกรหัสผ่าน")
});

type LoginForm = z.infer<typeof loginSchema>;
type AuthMode = "register" | "login";

export default function LoginScreen({ initialMode }: { initialMode: AuthMode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [serverError, setServerError] = useState<string | null>(null);
  const registerForm = useRegistrationForm();
  const loginForm = useForm<LoginForm>({
    resolver: schemaResolver(loginSchema),
    mode: "onBlur",
    reValidateMode: "onChange",
    defaultValues: { email: "", password: "" }
  });
  const pending = registerForm.formState.isSubmitting || loginForm.formState.isSubmitting;

  function selectMode(nextMode: AuthMode) {
    if (pending || nextMode === mode) return;
    setServerError(null);
    registerForm.clearErrors();
    loginForm.clearErrors();
    setMode(nextMode);
  }

  async function login(values: LoginForm) {
    setServerError(null);
    try {
      await apiFetch("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify(values)
      });
      clearTenantAuthCache(queryClient);
      noteSignedIn(true);
      router.push("/farms");
    } catch (error) {
      setServerError(notYourTyping(error) ?? LOGIN_FAILURE);
    }
  }

  return (
    <div className="as-auth-page">
      <a className="as-skip-link" href="#main-content">
        ข้ามไปยังเนื้อหา
      </a>
      <header className="as-auth-header">
        <Link className="as-public-brand" href="/" prefetch={false} aria-label="AgriScope Thailand หน้าหลัก">
          <AgriScopeWordmark reverse />
        </Link>
      </header>

      <main id="main-content" className="as-auth-main" tabIndex={-1}>
        <div className="as-auth-layout">
          <section className="as-auth-form-panel" aria-labelledby="auth-title">
            <h1 id="auth-title" className="as-auth-title">
              {mode === "register" ? "สมัครสมาชิก" : "เข้าสู่ระบบ"}
            </h1>

            <noscript><p className="as-auth-intro">เปิด JavaScript เพื่อสมัครสมาชิกหรือเข้าสู่ระบบ</p></noscript>
            <div className="as-auth-modes" role="group" aria-label="สมัครสมาชิกหรือเข้าสู่ระบบ">
              <button
                type="button"
                aria-pressed={mode === "register"}
                disabled={pending}
                onClick={() => selectMode("register")}
              >
                สมัครสมาชิก
              </button>
              <button
                type="button"
                aria-pressed={mode === "login"}
                disabled={pending}
                onClick={() => selectMode("login")}
              >
                เข้าสู่ระบบ
              </button>
            </div>

            {mode === "login" && serverError ? (
              <p className="as-server-error" role="alert">
                {serverError}
              </p>
            ) : null}

            {mode === "register" ? (
              <RegistrationFields form={registerForm} />
            ) : (
              <form className="as-auth-form" method="post" noValidate onSubmit={loginForm.handleSubmit(login)}>
                <FormInput
                  label="อีเมล"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  aria-required="true"
                  error={loginForm.formState.errors.email?.message}
                  disabled={pending}
                  {...loginForm.register("email")}
                />
                <FormInput
                  label="รหัสผ่าน"
                  type="password"
                  autoComplete="current-password"
                  aria-required="true"
                  error={loginForm.formState.errors.password?.message}
                  disabled={pending}
                  {...loginForm.register("password")}
                />
                <Button
                  className="as-auth-submit"
                  type="submit"
                  size="lg"
                  isLoading={loginForm.formState.isSubmitting}
                  loadingLabel="กำลังเข้าสู่ระบบ…"
                >
                  เข้าสู่ระบบ
                </Button>
              <p className="as-auth-note">ลืมรหัสผ่าน ให้ติดต่อผู้ดูแล AgriScope เพื่อตั้งรหัสใหม่</p>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
