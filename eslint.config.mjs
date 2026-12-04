import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const SERVER_ONLY_PATTERNS = [
  {
    group: ["@/server/*", "@/server/**", "**/server/**"],
    message: "前端代码禁止直接导入服务端模块 (@/server/*)，请通过 @/client/api 调用后端接口。",
  },
  {
    group: ["@prisma/client", "prisma", "bcryptjs", "jose", "@modelcontextprotocol/*"],
    message: "前端代码禁止导入服务端依赖（Prisma / 加密 / JWT / MCP SDK）。",
  },
  {
    group: ["next/headers", "next/server"],
    message: "前端代码禁止导入 Next.js 服务端 API（next/headers, next/server）。",
  },
];

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "coverage/**",
      "next-env.d.ts",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  // 1. Frontend boundary: forbid any server imports
  {
    files: [
      "src/components/**/*.{ts,tsx}",
      "src/client/**/*.{ts,tsx}",
      "src/app/**/page.{ts,tsx}",
      "src/app/layout.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: SERVER_ONLY_PATTERNS,
        },
      ],
    },
  },
  // 2. UI component boundary: force all network calls through @/client/api domain SDKs
  {
    files: ["src/components/**/*.{ts,tsx}", "src/app/**/page.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...SERVER_ONLY_PATTERNS,
            {
              group: ["@/client/api/http"],
              message: "UI 组件禁止直接导入底层 HTTP 客户端，请使用 @/client/api 暴露的领域 API。",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message: "UI 组件禁止直接调用全局 fetch，请统一通过 @/client/api 发起请求。",
        },
        {
          name: "EventSource",
          message: "UI 组件禁止直接实例化 EventSource，请使用 @/client/api 中的 subscribeRealtimeEvents。",
        },
      ],
    },
  },
  // 3. Backend boundary: forbid client/UI imports
  {
    files: [
      "src/server/**/*.{ts,tsx}",
      "src/app/api/**/*.{ts,tsx}",
      "src/app/.well-known/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/client/*", "@/client/**", "@/components/*", "@/components/**"],
              message: "后端代码禁止导入前端模块 (@/client/*, @/components/*)。",
            },
            {
              group: ["react", "react-dom", "next-themes", "@dnd-kit/*", "lucide-react"],
              message: "后端代码禁止导入前端 UI 框架与组件库。",
            },
          ],
        },
      ],
    },
  },
  // 4. Shared boundary: keep isomorphic & dependency-free from both client and server layers
  {
    files: ["src/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/client/*",
                "@/client/**",
                "@/server/*",
                "@/server/**",
                "@/components/*",
                "@/components/**",
                "@prisma/client",
                "next/*",
                "react",
                "react-dom",
              ],
              message: "src/shared 仅允许存放前后端共享的纯类型与纯函数，禁止依赖 client/server/Next/React/Prisma。",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
