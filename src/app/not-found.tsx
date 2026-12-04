import Link from "next/link";
import { Compass } from "lucide-react";
import { Card, Heading, Text } from "@/design-system";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <Card padding="lg" className="w-full max-w-md space-y-4 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-card bg-accent-soft text-accent">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <Heading level="section" as="h1">
            未找到该页面（404）
          </Heading>
          <Text variant="caption" tone="secondary">
            访问的地址不存在或无权查看，请返回 Orbit 工作台首页。
          </Text>
        </div>
        <div className="pt-1">
          <Link
            href="/"
            className="inline-flex h-8 items-center justify-center rounded-control bg-action px-3.5 text-label font-medium text-action-fg shadow-ds-xs hover:bg-action-hover"
          >
            返回工作台首页
          </Link>
        </div>
      </Card>
    </div>
  );
}
