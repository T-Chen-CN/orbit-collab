import { notFound } from "next/navigation";
import { DesignSystemShowcase } from "@/components/dev/DesignSystemShowcase";

export default function DesignSystemDevPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <DesignSystemShowcase />;
}
