"use client";

import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button, Card, Heading, Text } from "@/design-system";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <Card padding="lg" className="w-full max-w-md space-y-4 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-card bg-danger-soft text-danger">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <Heading level="section" as="h1">
            页面渲染遇到意外错误
          </Heading>
          <Text variant="caption" tone="secondary">
            {error.message || "发生未知客户端异常，请尝试重新加载当前视图。"}
          </Text>
        </div>
        <div className="flex justify-center gap-2 pt-1">
          <Button variant="primary" size="sm" onClick={() => reset()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>重试</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => window.location.assign("/")}>
            返回工作台
          </Button>
        </div>
      </Card>
    </div>
  );
}
