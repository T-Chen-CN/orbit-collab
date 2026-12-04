"use client";

import React, { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { ApiClientError, apiFetch } from "@/lib/api-client";
import { UserSummary } from "@/types/orbit";

export function SetupView({
  setupTokenRequired,
  onInitialized,
  onAlreadyInitialized,
}: {
  setupTokenRequired: boolean;
  onInitialized: (user: UserSummary) => void;
  onAlreadyInitialized: () => void;
}) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const [setupToken, setSetupToken] = useState("");
  const [showSetupToken, setShowSetupToken] = useState(false);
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

  const passwordTooShort = password.length > 0 && password.length < 8;
  const passwordMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (setupTokenRequired && !setupToken.trim()) {
      setError("请输入部署配置中的初始化口令（ORBIT_SETUP_TOKEN）。");
      return;
    }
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
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致，请重新确认。");
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<{ user: UserSummary }>("/api/auth/setup", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          title: title.trim() || "系统管理员",
          password,
          ...(setupTokenRequired ? { setupToken: setupToken.trim() } : {}),
        }),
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
        {/* Left Guidance Panel */}
        <div className="flex flex-col justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-7 md:col-span-6 md:border-b-0 md:border-r">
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
                  首次部署交互式初始化向导
                </div>
              </div>
            </div>

            <div className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>全新空库检测 · 等待创建首位管理员</span>
            </div>

            <h1 className="mt-4 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              初始化你的 Orbit 研发协作工作台
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              当前数据库尚未创建任何账号。请在右侧亲自设置首位系统管理员账号（ADMIN），无需在环境变量中明文存放密码。
            </p>

            <div className="mt-6 space-y-3">
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <div>
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    一次性初始化，完成后永久锁定
                  </div>
                  <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    首位管理员创建成功后，初始化接口（/api/auth/setup）会自动永久关闭，后续仅支持正常登录与管理员后台添加成员。
                  </div>
                </div>
              </div>

              {setupTokenRequired && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="text-xs font-medium text-amber-800 dark:text-amber-300">
                      已开启 ORBIT_SETUP_TOKEN 防抢注保护
                    </div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-amber-700/90 dark:text-amber-200/80">
                      本次初始化需要输入服务器部署时生成的初始化口令，防止公网扫描器抢先注册管理员。
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" />
                <div>
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    创建后自动登录并进入工作台
                  </div>
                  <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    进入工作台后即可创建第一个研发项目、配置团队成员与工作流，并通过 OAuth 2.1 / PAT 接入 AI Agent MCP。
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 border-t border-[var(--border-hairline)] pt-4 text-[11px] text-[var(--text-muted)]">
            建议为管理员设置 12 位以上包含大小写字母、数字与符号的高强度密码。
          </div>
        </div>

        {/* Right Interactive Setup Form */}
        <div className="flex flex-col justify-center p-7 md:col-span-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">创建系统管理员账号</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            该账号拥有全部项目、成员权限、Git Webhook 与 MCP 团队审计权限
          </p>

          <form className="mt-5 space-y-3.5" onSubmit={handleSubmit}>
            {setupTokenRequired && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  初始化口令 <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showSetupToken ? "text" : "password"}
                    autoComplete="off"
                    placeholder="输入部署生成的 ORBIT_SETUP_TOKEN"
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                    required
                    className="h-9 w-full rounded-lg border border-amber-500/50 bg-[var(--bg-canvas)] pl-3 pr-9 font-mono-code text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSetupToken((v) => !v)}
                    title={showSetupToken ? "隐藏口令" : "显示口令"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showSetupToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  管理员姓名 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  autoComplete="name"
                  placeholder="例如：张明"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={60}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  职位 / 头衔
                </label>
                <input
                  type="text"
                  placeholder="系统管理员"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={60}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                工作邮箱 <span className="text-rose-500">*</span>
              </label>
              <input
                type="email"
                autoComplete="username"
                placeholder="admin@your-company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span>
                  登录密码 <span className="text-rose-500">*</span>
                </span>
                <span
                  className={
                    passwordTooShort
                      ? "text-[11px] text-rose-500"
                      : "text-[11px] font-normal text-[var(--text-muted)]"
                  }
                >
                  至少 8 位字符
                </span>
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="请设置高强度密码（至少 8 位）"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  maxLength={128}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] pl-3 pr-9 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  title={showPassword ? "隐藏密码" : "显示密码"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span>
                  确认密码 <span className="text-rose-500">*</span>
                </span>
                {passwordMismatch && (
                  <span className="text-[11px] text-rose-500">两次输入的密码不一致</span>
                )}
              </label>
              <input
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="请再次输入密码"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                maxLength={128}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            {alreadyDone ? (
              <button
                type="button"
                onClick={onAlreadyInitialized}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-indigo-500"
              >
                前往登录页面
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={loading}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {loading ? "正在初始化工作台..." : "创建管理员并进入工作台"}
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
