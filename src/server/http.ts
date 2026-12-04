import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/server/auth/types";
import { assertServerOnly } from "@/server/guard";

assertServerOnly("@/server/http");

export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function handleApiError(err: unknown) {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof ZodError) {
    const first = err.errors[0];
    return NextResponse.json(
      {
        error: first ? `参数校验失败：${first.path.join(".")} ${first.message}` : "请求参数无效",
        code: "VALIDATION_ERROR",
      },
      { status: 400 }
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: "请求体不是有效的 JSON 格式。", code: "INVALID_JSON" },
      { status: 400 }
    );
  }
  console.error("[API Error]", err);
  return NextResponse.json(
    { error: "服务器内部错误，请查看服务端日志。", code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}
