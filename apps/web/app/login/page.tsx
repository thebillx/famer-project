import LoginScreen from "./LoginScreen";

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const { mode } = await searchParams;
  const initialMode = (Array.isArray(mode) ? mode[0] : mode) === "login" ? "login" : "register";
  return <LoginScreen key={initialMode} initialMode={initialMode} />;
}
