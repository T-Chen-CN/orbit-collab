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

const DESIGN_SYSTEM_SYNTAX_RULES = [
  {
    selector: "Literal[value=/\\btext-\\[\\d+(?:\\.\\d+)?px\\]/]",
    message:
      "禁止手写任意像素字号（text-[*px]），请使用设计系统语义字阶（text-display / page-title / section-title / body / label / caption / micro）。",
  },
  {
    selector: "TemplateElement[value.raw=/\\btext-\\[\\d+(?:\\.\\d+)?px\\]/]",
    message:
      "禁止手写任意像素字号（text-[*px]），请使用设计系统语义字阶（text-display / page-title / section-title / body / label / caption / micro）。",
  },
  {
    selector: "Literal[value=/\\borbit-(?:btn-primary|input|card|popover|modal)\\b/]",
    message: "禁止使用已废弃的 .orbit-* 过渡样式类，请直接使用 @/design-system 中的受控组件。",
  },
  {
    selector: "TemplateElement[value.raw=/\\borbit-(?:btn-primary|input|card|popover|modal)\\b/]",
    message: "禁止使用已废弃的 .orbit-* 过渡样式类，请直接使用 @/design-system 中的受控组件。",
  },
  {
    selector:
      "Literal[value=/\\b(?:bg|text|border|ring|from|to|fill|stroke)-(?:rose|emerald|amber|sky|blue|indigo|violet|purple|slate|zinc|gray|neutral|stone|red|green|yellow|orange|teal|cyan|pink|fuchsia|lime)-\\d+\\b/]",
    message:
      "禁止在业务视图散写原始 Tailwind 色板，请使用设计系统语义色（success / warning / danger / info / accent / fg / surface）。",
  },
  {
    selector:
      "TemplateElement[value.raw=/\\b(?:bg|text|border|ring|from|to|fill|stroke)-(?:rose|emerald|amber|sky|blue|indigo|violet|purple|slate|zinc|gray|neutral|stone|red|green|yellow|orange|teal|cyan|pink|fuchsia|lime)-\\d+\\b/]",
    message:
      "禁止在业务视图散写原始 Tailwind 色板，请使用设计系统语义色（success / warning / danger / info / accent / fg / surface）。",
  },
  {
    selector: "Literal[value=/\\b(?:bg|text|border|ring)-\\[#[0-9a-fA-F]{3,8}\\]/]",
    message: "禁止在工具类中硬编码十六进制色值，请使用设计系统语义色 Token。",
  },
  {
    selector: "TemplateElement[value.raw=/\\b(?:bg|text|border|ring)-\\[#[0-9a-fA-F]{3,8}\\]/]",
    message: "禁止在工具类中硬编码十六进制色值，请使用设计系统语义色 Token。",
  },
  {
    selector: "Literal[value=/\\bz-\\[(?:[2-9]\\d|\\d{3,})\\]/]",
    message:
      "禁止手写高层级任意 z-index（>=20），请使用设计系统层级阶梯（z-sticky / z-dropdown / z-drawer / z-modal / z-command / z-toast）。",
  },
  {
    selector: "TemplateElement[value.raw=/\\bz-\\[(?:[2-9]\\d|\\d{3,})\\]/]",
    message:
      "禁止手写高层级任意 z-index（>=20），请使用设计系统层级阶梯（z-sticky / z-dropdown / z-drawer / z-modal / z-command / z-toast）。",
  },
];

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "coverage/**",
      "next-env.d.ts",
      "packages/*/dist/**",
      "plugins/dist/**",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  // 1. Design System boundary: pure tokens, motion & UI primitives (zero feature/API/server coupling)
  {
    files: ["src/design-system/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...SERVER_ONLY_PATTERNS,
            {
              group: ["@/client/*", "@/client/**", "@/components/*", "@/components/**"],
              message: "设计系统层 (src/design-system) 必须保持纯净，禁止反向导入 client API 或业务组件。",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message: "设计系统层禁止直接发起网络请求。",
        },
        {
          name: "EventSource",
          message: "设计系统层禁止直接实例化 EventSource。",
        },
      ],
    },
  },
  // 2. Frontend client layer boundary: forbid any server imports
  {
    files: [
      "src/client/**/*.{ts,tsx}",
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
  // 3. UI components & pages boundary: enforce @/client/api, @/design-system, and zero style drift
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
            {
              group: ["motion", "motion/*", "framer-motion"],
              message: "UI 组件禁止直接导入 motion/react，请统一通过 @/design-system/motion 使用标准动效原语。",
            },
            {
              group: ["@/components/ui/*", "@/components/ui/**"],
              message: "通用 UI 组件已统一迁入 @/design-system，业务组件请从 @/components/domain 导入。",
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
      "no-restricted-syntax": ["error", ...DESIGN_SYSTEM_SYNTAX_RULES],
    },
  },
  // 4. Backend boundary: forbid client, design-system, and UI imports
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
              group: [
                "@/client/*",
                "@/client/**",
                "@/components/*",
                "@/components/**",
                "@/design-system",
                "@/design-system/*",
                "@/design-system/**",
              ],
              message: "后端代码禁止导入前端模块 (@/client/*, @/components/*, @/design-system/*)。",
            },
            {
              group: ["react", "react-dom", "next-themes", "@dnd-kit/*", "lucide-react", "motion", "motion/*"],
              message: "后端代码禁止导入前端 UI 框架、动效库与组件库。",
            },
          ],
        },
      ],
    },
  },
  // 5. Shared boundary: keep isomorphic & dependency-free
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
                "@/design-system",
                "@/design-system/*",
                "@/design-system/**",
                "@prisma/client",
                "next/*",
                "react",
                "react-dom",
                "motion",
                "motion/*",
              ],
              message: "src/shared 仅允许存放前后端共享的纯类型与纯函数，禁止依赖 client/server/design-system/Next/React/Prisma。",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
