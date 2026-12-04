"use client";

import React, { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { ArrowRight, Bot, CalendarRange, Moon, ShieldCheck, Sun } from "lucide-react";
import { authApi } from "@/client/api";
import { OrbitLogoMark } from "@/components/domain";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  FadeIn,
  Field,
  Heading,
  Input,
  StaggerGroup,
  StaggerItem,
  Text,
} from "@/design-system";
import type { DemoUserSummary, UserSummary } from "@/shared/types/orbit";

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "管理员",
  MEMBER: "研发",
  VIEWER: "只读",
};

export function LoginView({
  demoUsers,
  onLoggedIn,
}: {
  demoUsers: DemoUserSummary[];
  onLoggedIn: (user: UserSummary) => void;
}) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const hasDemoUsers = demoUsers.length > 0;

  useEffect(() => setMounted(true), []);

  async function doLogin(targetEmail: string, targetPassword: string) {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const res = await authApi.login({ email: targetEmail, password: targetPassword });
      onLoggedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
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
              星轨研发协作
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

      {/* Main Centered Split Card */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 pb-12 pt-2">
        <FadeIn y={10} className="w-full max-w-[900px]">
          <Card className="grid grid-cols-1 overflow-hidden rounded-modal md:grid-cols-12">
            {/* Left: Editorial Intro & Quick Demo Switcher */}
            <div className="flex flex-col justify-between border-b border-hairline bg-sidebar p-8 md:col-span-7 md:border-b-0 md:border-r">
              <div>
                <Badge
                  tone="neutral"
                  shape="pill"
                  size="md"
                  dotColor="var(--accent)"
                  className="bg-surface gap-1.5"
                >
                  AI 原生研发项目协作平台
                </Badge>

                <Heading level="display" as="h1" className="mt-4 leading-[1.3]">
                  排期、负载与 AI 协同，
                  <br />
                  在同一条轨道上清晰运转
                </Heading>

                {hasDemoUsers ? (
                  <>
                    <Text variant="caption" tone="secondary" className="mt-2.5 leading-relaxed">
                      当前处于本地演示模式，点击下方任意角色可一键体验对应权限视图：
                    </Text>
                    <StaggerGroup className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {demoUsers.map((u) => (
                        <StaggerItem key={u.id}>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => doLogin(u.email, "orbit123")}
                            className="group flex w-full items-center justify-between rounded-card border border-hairline bg-surface px-3 py-2.5 text-left transition-[border-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:border-strong hover:shadow-ds-xs disabled:opacity-50"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Avatar name={u.name} color={u.avatarColor} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <Text as="span" variant="label" className="truncate">
                                    {u.name}
                                  </Text>
                                  <Badge tone="neutral" size="xs">
                                    {ROLE_LABEL[u.role] ?? u.role}
                                  </Badge>
                                </div>
                                <Text variant="caption" tone="muted" className="truncate">
                                  {u.title}
                                </Text>
                              </div>
                            </div>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-fg-muted opacity-0 transition-[opacity,transform] duration-[var(--duration-fast)] ease-[var(--ease-standard)] group-hover:translate-x-0.5 group-hover:opacity-100" />
                          </button>
                        </StaggerItem>
                      ))}
                    </StaggerGroup>
                  </>
                ) : (
                  <Text variant="body" tone="secondary" className="mt-3 leading-relaxed">
                    使用工作邮箱登录 Orbit 工作台，统一管理 WBS 拆解、执行看板、DAG
                    依赖甘特图、成员产能矩阵与 OAuth 2.1 远程 MCP 接入。
                  </Text>
                )}
              </div>

              <div className="mt-7 grid grid-cols-3 gap-2 border-t border-hairline pt-5 text-caption text-fg-muted">
                <div className="flex items-center gap-1.5">
                  <CalendarRange className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
                  <span className="truncate">甘特级联排期</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Bot className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
                  <span className="truncate">标准 MCP 服务端</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
                  <span className="truncate">人机同权审计</span>
                </div>
              </div>
            </div>

            {/* Right: Focused Login Form */}
            <div className="flex flex-col justify-center bg-surface p-8 md:col-span-5">
              <div>
                <Heading level="section" as="h2">
                  账号密码登录
                </Heading>
                {hasDemoUsers ? (
                  <Text variant="caption" tone="secondary" className="mt-1.5">
                    演示账号统一密码：
                    <code className="font-mono-code ml-1 rounded-md border border-hairline bg-subtle px-1.5 py-0.5 text-caption text-fg">
                      orbit123
                    </code>
                  </Text>
                ) : (
                  <Text variant="caption" tone="secondary" className="mt-1.5">
                    输入你的企业工作邮箱与密码进入工作台
                  </Text>
                )}
              </div>

              <form
                className="mt-6 space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void doLogin(email, password);
                }}
              >
                <Field label="工作邮箱">
                  <Input
                    type="email"
                    autoComplete="username"
                    placeholder="name@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </Field>

                <Field label="密码">
                  <Input
                    type="password"
                    autoComplete="current-password"
                    placeholder="请输入登录密码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </Field>

                {error && <Alert tone="danger">{error}</Alert>}

                <Button type="submit" variant="primary" size="md" fullWidth loading={loading} className="mt-1">
                  <span>{loading ? "登录中..." : "进入工作台"}</span>
                  {!loading && <ArrowRight className="h-3.5 w-3.5" />}
                </Button>
              </form>
            </div>
          </Card>
        </FadeIn>
      </main>
    </div>
  );
}
