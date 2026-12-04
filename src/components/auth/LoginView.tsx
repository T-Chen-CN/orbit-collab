"use client";

import React, { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { ArrowRight, Bot, CalendarRange, Moon, ShieldCheck, Sun } from "lucide-react";
import { Avatar, OrbitLogoMark } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { UserSummary } from "@/types/orbit";

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "管理员",
  MEMBER: "研发",
  VIEWER: "只读",
};

export function LoginView({
  demoUsers,
  onLoggedIn,
}: {
  demoUsers: {
    id: string;
    email: string;
    name: string;
    title: string;
    avatarColor: string;
    role: string;
  }[];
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
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<{ user: UserSummary }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: targetEmail, password: targetPassword }),
      });
      onLoggedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="orbit-dot-grid relative flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Integrated Top Bar */}
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <OrbitLogoMark size="md" />
          <div className="flex items-baseline gap-2">
            <span className="text-[14px] font-semibold tracking-tight">Orbit</span>
            <span className="text-xs text-[var(--text-muted)]">星轨研发协作</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          title="切换亮色/深色主题"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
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
        </button>
      </header>

      {/* Main Centered Split Card */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 pb-12 pt-2">
        <div className="orbit-card grid w-full max-w-[900px] grid-cols-1 overflow-hidden rounded-2xl md:grid-cols-12">
          {/* Left: Editorial Intro & Quick Demo Switcher */}
          <div className="flex flex-col justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-8 md:col-span-7 md:border-b-0 md:border-r">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                <span>AI 原生研发项目协作平台</span>
              </div>

              <h1 className="mt-4 text-[22px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
                排期、负载与 AI 协同，
                <br />
                在同一条轨道上清晰运转
              </h1>

              {hasDemoUsers ? (
                <>
                  <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    当前处于本地演示模式，点击下方任意角色可一键体验对应权限视图：
                  </p>
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {demoUsers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        disabled={loading}
                        onClick={() => doLogin(u.email, "orbit123")}
                        className="group flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-left transition-all hover:border-[var(--border-strong)] hover:shadow-xs disabled:opacity-50"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={u.name} color={u.avatarColor} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                                {u.name}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                                {ROLE_LABEL[u.role] ?? u.role}
                              </span>
                            </div>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {u.title}
                            </div>
                          </div>
                        </div>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  使用工作邮箱登录 Orbit 工作台，统一管理 WBS 拆解、执行看板、DAG 依赖甘特图、成员产能矩阵与 OAuth 2.1 远程 MCP 接入。
                </p>
              )}
            </div>

            <div className="mt-7 grid grid-cols-3 gap-2 border-t border-[var(--border-hairline)] pt-5 text-[11px] text-[var(--text-muted)]">
              <div className="flex items-center gap-1.5">
                <CalendarRange className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">甘特级联排期</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">标准 MCP 服务端</span>
              </div>
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">人机同权审计</span>
              </div>
            </div>
          </div>

          {/* Right: Focused Login Form */}
          <div className="flex flex-col justify-center bg-[var(--bg-surface)] p-8 md:col-span-5">
            <div>
              <h2 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
                账号密码登录
              </h2>
              {hasDemoUsers ? (
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  演示账号统一密码：
                  <code className="font-mono-code ml-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]">
                    orbit123
                  </code>
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  输入你的企业工作邮箱与密码进入工作台
                </p>
              )}
            </div>

            <form
              className="mt-6 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                doLogin(email, password);
              }}
            >
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                  工作邮箱
                </label>
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="orbit-input h-9 w-full rounded-lg px-3 text-[13px]"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                  密码
                </label>
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder="请输入登录密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="orbit-input h-9 w-full rounded-lg px-3 text-[13px]"
                />
              </div>

              {error && (
                <div className="relative overflow-hidden rounded-lg border border-rose-500/25 bg-rose-500/[0.06] py-2 pl-3.5 pr-3 text-xs text-rose-700 dark:text-rose-300">
                  <span className="absolute inset-y-0 left-0 w-[2.5px] bg-rose-500" />
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="orbit-btn-primary mt-1 flex h-9 w-full items-center justify-center gap-2 rounded-lg px-4 text-[13px] font-medium disabled:opacity-50"
              >
                <span>{loading ? "登录中..." : "进入工作台"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
