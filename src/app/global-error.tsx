"use client";

import React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-CN">
      <body className="flex min-h-screen items-center justify-center bg-canvas p-6 text-fg">
        <div className="w-full max-w-md space-y-4 rounded-card border border-hairline bg-surface p-6 text-center shadow-ds-sm">
          <h1 className="text-section-title font-semibold">Orbit 应用遇到严重异常</h1>
          <p className="text-caption text-fg-secondary">
            {error.message || "应用根布局渲染失败，请点击重试或刷新页面。"}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-8 items-center justify-center rounded-control bg-action px-3.5 text-label font-medium text-action-fg"
          >
            重新加载
          </button>
        </div>
      </body>
    </html>
  );
}
