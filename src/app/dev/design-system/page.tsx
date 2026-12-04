import { notFound } from "next/navigation";

export default async function DesignSystemDevPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }
  const { DesignSystemShowcase } = await import("@/components/dev/DesignSystemShowcase");
  return <DesignSystemShowcase />;
}
