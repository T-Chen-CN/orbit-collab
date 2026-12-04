import { Spinner, Text } from "@/design-system";

export default function RootLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <div className="flex items-center gap-2.5">
        <Spinner size="md" />
        <Text variant="body" tone="secondary">
          正在加载 Orbit 工作台...
        </Text>
      </div>
    </div>
  );
}
