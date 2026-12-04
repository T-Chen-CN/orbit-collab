"use client";

import React, { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { ApiClientError, authApi } from "@/client/api";
import { OrbitLogoMark } from "@/components/domain";
import {
  Alert,
  Badge,
  Button,
  Card,
  FadeIn,
  Field,
  Heading,
  IconButton,
  Input,
  Text,
} from "@/design-system";
import type { UserSummary } from "@/shared/types/orbit";

export function SetupView({
  onInitialized,
  onAlreadyInitialized,
}: {
  onInitialized: (user: UserSummary) => void;
  onAlreadyInitialized: () => void;
}) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [title, setTitle] = useState("系统管理员");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [alreadyDone, setAlreadyDone] = useState(false);

  useEffect(() => setMounted(true), []);

  const passwordByteLength = new TextEncoder().encode(password).length;
  const passwordTooShort = password.length > 0 && password.length < 8;
  const passwordTooLong = passwordByteLength > 72;
  const passwordMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError("");

    if (!name.trim()) {
      setError("请输入管理员姓名。");
      return;
    }
    if (!email.trim()) {
      setError("请输入管理员邮箱。");
      return;
    }
    if (password.length < 8) {
      setError("管理员密码至少需要 8 位字符。");
      return;
    }
    if (passwordTooLong) {
      setError("管理员密码 UTF-8 字节长度不能超过 72 字节。");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致，请重新确认。");
      return;
    }

    setLoading(true);
    try {
      const res = await authApi.setup({
        name: name.trim(),
        email: email.trim(),
        title: title.trim() || "系统管理员",
        password,
      });
      onInitialized(res.user);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SETUP_ALREADY_COMPLETED") {
        setAlreadyDone(true);
        setError("系统已完成初始化，请直接使用已创建的管理员账号登录。");
      } else {
        setError(err instanceof Error ? err.message : "初始化失败，请稍后重试。");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="orbit-dot-grid relative flex min-h-screen flex-col bg-canvas text-fg">
      {/* Integrated Top Bar */}
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <OrbitLogoMark size="md" />
          <div className="flex items-baseline gap-2">
            <Text as="span" variant="label" className="font-semibold tracking-tight">
              Orbit
            </Text>
            <Text as="span" variant="caption" tone="muted">
              首次部署初始化向导
            </Text>
          </div>
        </div>

        <Button
          variant="secondary"
          size="sm"
          title="切换亮色/深色主题"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {mounted && theme === "dark" ? (
            <>
              <Sun className="h-3.5 w-3.5" />
              <span>浅色外观</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5" />
              <span>深色外观</span>
            </>
          )}
        </Button>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 pb-12 pt-2">
        <FadeIn y={10} className="w-full max-w-[900px]">
          <Card className="grid grid-cols-1 overflow-hidden rounded-modal md:grid-cols-12">
            {/* Left Guidance Panel */}
            <div className="flex flex-col justify-between border-b border-hairline bg-sidebar p-8 md:col-span-6 md:border-b-0 md:border-r">
              <div>
                <Badge tone="neutral" shape="pill" size="md" className="bg-surface gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                  <span>空库检测 · 等待创建首位管理员</span>
                </Badge>

                <Heading level="display" as="h1" className="mt-4 leading-[1.3]">
                  初始化你的 Orbit 工作台
                </Heading>
                <Text variant="caption" tone="secondary" className="mt-2.5 leading-relaxed">
                  当前数据库尚未创建任何账号。请在右侧设置首位系统管理员账号（ADMIN），无需在环境变量中明文存放密码。
                </Text>

                <Card elevation="flat" className="mt-6 divide-y divide-hairline overflow-hidden">
                  <div className="flex items-start gap-3 p-3.5">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    <div>
                      <Text variant="label">一次性初始化，完成后永久锁定</Text>
                      <Text variant="caption" tone="muted" className="mt-0.5 leading-relaxed">
                        首位管理员创建成功后，初始化接口（/api/auth/setup）自动永久关闭，后续仅支持正常登录与后台增删成员。
                      </Text>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                    <div>
                      <Text variant="label">创建后自动登录并进入工作台</Text>
                      <Text variant="caption" tone="muted" className="mt-0.5 leading-relaxed">
                        进入后即可创建研发项目、配置团队成员与工作流，并通过 OAuth 2.1 / PAT 接入 AI Agent MCP。
                      </Text>
                    </div>
                  </div>
                </Card>
              </div>

              <Text variant="caption" tone="muted" className="mt-6 border-t border-hairline pt-4">
                建议为管理员设置 12 位以上包含大小写字母、数字与符号的高强度密码。
              </Text>
            </div>

            {/* Right Interactive Setup Form */}
            <div className="flex flex-col justify-center bg-surface p-8 md:col-span-6">
              <Heading level="section" as="h2">
                创建系统管理员账号
              </Heading>
              <Text variant="caption" tone="secondary" className="mt-1">
                该账号拥有全部项目、成员权限、Git Webhook 与 MCP 审计权限
              </Text>

              <form className="mt-5 space-y-3.5" onSubmit={handleSubmit}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="管理员姓名" required>
                    <Input
                      type="text"
                      autoComplete="name"
                      placeholder="例如：张明"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      maxLength={60}
                    />
                  </Field>

                  <Field label="职位 / 头衔">
                    <Input
                      type="text"
                      placeholder="系统管理员"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      maxLength={60}
                    />
                  </Field>
                </div>

                <Field label="工作邮箱" required>
                  <Input
                    type="email"
                    autoComplete="username"
                    placeholder="admin@your-company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </Field>

                <Field
                  label="登录密码"
                  required
                  error={
                    passwordTooShort
                      ? "至少 8 位字符"
                      : passwordTooLong
                        ? "密码 UTF-8 字节长度不能超过 72 字节"
                        : undefined
                  }
                  hint={!passwordTooShort && !passwordTooLong ? "8–72 字节" : undefined}
                >
                  <div className="relative">
                    <Input
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="请设置高强度密码（至少 8 位）"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={8}
                      maxLength={72}
                      invalid={passwordTooShort || passwordTooLong}
                      className="pr-9"
                    />
                    <IconButton
                      size="xs"
                      onClick={() => setShowPassword((v) => !v)}
                      title={showPassword ? "隐藏密码" : "显示密码"}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2"
                    >
                      {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </IconButton>
                  </div>
                </Field>

                <Field
                  label="确认密码"
                  required
                  error={passwordMismatch ? "两次输入的密码不一致" : undefined}
                >
                  <Input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="请再次输入密码"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={72}
                    invalid={passwordMismatch}
                  />
                </Field>

                {error && <Alert tone="danger">{error}</Alert>}

                {alreadyDone ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    fullWidth
                    onClick={onAlreadyInitialized}
                  >
                    <span>前往登录页面</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button type="submit" variant="primary" size="md" fullWidth loading={loading}>
                    <span>{loading ? "正在初始化工作台..." : "创建管理员并进入工作台"}</span>
                    {!loading && <ArrowRight className="h-3.5 w-3.5" />}
                  </Button>
                )}
              </form>
            </div>
          </Card>
        </FadeIn>
      </main>
    </div>
  );
}
