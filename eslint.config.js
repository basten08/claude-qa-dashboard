import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

const unusedVars = ["warn", { args: "none", caughtErrors: "none" }];

export default [
  { ignores: ["node_modules/**", "backend/node_modules/**", "dist/**"] },
  js.configs.recommended,

  // Frontend (React + Vite)
  {
    files: ["src/**/*.{js,jsx}"],
    plugins: { react, "react-hooks": reactHooks },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: "detect" } },
    rules: {
      "react/jsx-uses-vars": "error", // tandai komponen/variabel yang dipakai di JSX
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "no-unused-vars": unusedVars,
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },

  // Backend (Node, CommonJS)
  {
    files: ["backend/**/*.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "commonjs", globals: globals.node },
    rules: { "no-unused-vars": unusedVars, "no-empty": ["error", { allowEmptyCatch: true }] },
  },

  // File konfigurasi di root (ESM, Node)
  {
    files: ["*.config.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: globals.node },
  },
];
