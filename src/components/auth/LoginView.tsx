"use client";

import React, { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { ArrowRight, Bot, Layers, Moon, ShieldCheck, Sparkles, Sun } from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { UserSummary } from "@/types/orbit";

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "管理员",
  MEMBER: "开发成员",
  VIEWER: "只读访客",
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
    <div className="relative flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 py-10">
      {/* Top-right theme switcher */}
      <button
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        title="切换亮色/深色主题"
        className="fixed right-5 top-5 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] shadow-xs hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        {mounted && theme === "dark" ? (
          <>
            <Sun className="h-3.5 w-3.5" />
            <span>亮色</span>
          </>
        ) : (
          <>
            <Moon className="h-3.5 w-3.5" />
            <span>深色</span>
          </>
        )}
      </button>

      <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl md:grid-cols-12">
        {/* Left Brand & Optional Local Demo Accounts */}
        <div className="flex flex-col justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-7 md:col-span-7 md:border-b-0 md:border-r">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
                <Layers className="h-4 w-4" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                  Orbit · 星轨协作
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  多人长周期研发进度 · 甘特排期 · 开放 MCP
                </div>
              </div>
            </div>

            <h1 className="mt-6 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              让大型研发项目的进度、分工与 AI Agent 协作一目了然
            </h1>

            {hasDemoUsers ? (
              <>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  当前为本地演示模式，已预置不同角色演示成员。点击下方任意成员即可一键登录体验权限边界：
                </p>
                <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {demoUsers.map((u) => (
                    <button
                      key={u.id}
                      disabled={loading}
                      onClick={() => doLogin(u.email, "orbit123")}
                      className="group flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-left transition-colors hover:border-indigo-500/50 hover:bg-[var(--bg-hover)]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={u.name} color={u.avatarColor} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                              {u.name}
                            </span>
                            <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                              {ROLE_LABEL[u.role] ?? u.role}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-muted)]">{u.title}</div>
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                请使用管理员为你分配的企业工作邮箱与密码登录工作台。支持实时协同看板、WBS 进度汇总、依赖甘特级联排期、工时复盘及 OAuth 2.1 远程 MCP 接入。
              </p>
            )}
          </div>

          <div className="mt-6 flex flex-wrap gap-4 border-t border-[var(--border-hairline)] pt-4 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
              甘特依赖自动顺延 + 撤销
            </span>
            <span className="inline-flex items-center gap-1">
              <Bot className="h-3.5 w-3.5 text-violet-500 dark:text-violet-400" />
              内置标准 MCP 端点 /api/mcp
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
              人机同权 & 实时 SSE
            </span>
          </div>
        </div>

        {/* Right Standard Login Form */}
        <div className="flex flex-col justify-center p-7 md:col-span-5">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">账号密码登录</h2>
          {hasDemoUsers ? (
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              本地演示账号默认密码：
              <code className="font-mono-code rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-primary)]">
                orbit123
              </code>
            </p>
          ) : (
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              输入你的 Orbit 工作账号与密码进入工作台
            </p>
          )}

          <form
            className="mt-5 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              doLogin(email, password);
            }}
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                工作邮箱
              </label>
              <input
                type="email"
                autoComplete="username"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                密码
              </label>
              <input
                type="password"
                autoComplete="current-password"
                placeholder="请输入登录密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-indigo-500 disabled:opacity-50"
            >
              {loading ? "登录中..." : "进入工作台"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
