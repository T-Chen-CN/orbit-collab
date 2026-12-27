import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, RateLimitError } from "@/server/auth/types";
import { assertServerOnly } from "@/server/guard";

assertServerOnly("@/server/http");

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export function ok<T>(data: T, status = 200, headers?: HeadersInit) {
  const merged = new Headers(headers);
  if (!merged.has("Cache-Control")) {
    merged.set("Cache-Control", "no-store");
  }
  return NextResponse.json(data, { status, headers: merged });
}

/**
 * Reads a Request body as UTF-8 text while enforcing a strict byte limit on the stream
 * to prevent unauthenticated heap-OOM attacks.
 */
export async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AppError(
        `请求体过大，最大允许 ${Math.round(maxBytes / 1024)} KB。`,
        413,
        "PAYLOAD_TOO_LARGE"
      );
    }
  }

  if (!request.body) {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new AppError(
        `请求体过大，最大允许 ${Math.round(maxBytes / 1024)} KB。`,
        413,
        "PAYLOAD_TOO_LARGE"
      );
    }
    return text;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AppError(
          `请求体过大，最大允许 ${Math.round(maxBytes / 1024)} KB。`,
          413,
          "PAYLOAD_TOO_LARGE"
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

/**
 * Reads and parses a JSON request body with a strict streaming byte cap (default 256 KB)
 * to prevent memory exhaustion across API routes.
 */
export async function readBoundedJson<T = unknown>(
  request: Request,
  maxBytes = 512 * 1024
): Promise<T> {
  const raw = await readBoundedText(request, maxBytes);
  if (!raw.trim()) {
    throw new SyntaxError("Empty JSON body");
  }
  return JSON.parse(raw) as T;
}

export function handleApiError(err: unknown) {
  if (err instanceof RateLimitError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(err.retryAfterSec),
        },
      }
    );
  }
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status, headers: NO_STORE_HEADERS }
    );
  }
  if (err instanceof ZodError) {
    const first = err.errors[0];
    return NextResponse.json(
      {
        error: first ? `参数校验失败：${first.path.join(".")} ${first.message}` : "请求参数无效",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: "请求体不是有效的 JSON 格式。", code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (err instanceof RangeError) {
    return NextResponse.json(
      { error: "请求参数超出合法范围，请检查输入。", code: "INVALID_RANGE" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return NextResponse.json(
        { error: "目标资源已存在或触发唯一性约束冲突。", code: "CONFLICT" },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    if (err.code === "P2025") {
      return NextResponse.json(
        { error: "目标记录不存在或已被删除。", code: "NOT_FOUND" },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    if (err.code === "P2003") {
      return NextResponse.json(
        { error: "目标资源存在关联引用，无法完成该操作。", code: "RELATION_CONFLICT" },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    if (err.code === "P2034") {
      return NextResponse.json(
        { error: "检测到并发写入冲突，请稍后重试。", code: "CONCURRENT_CONFLICT" },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
  }
  console.error("[API Error]", err);
  return NextResponse.json(
    { error: "服务器内部错误，请查看服务端日志。", code: "INTERNAL_ERROR" },
    { status: 500, headers: NO_STORE_HEADERS }
  );
}
