import js from "@eslint/js";
import ts from "typescript-eslint";
export default [
  { ignores: ["server/public/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "server/**/*.ts"],
    languageOptions: {
      parserOptions: { project: ["./tsconfig.json", "./server/tsconfig.json"] },
    },
    rules: { "@typescript-eslint/no-floating-promises": "error" },
  },
];
