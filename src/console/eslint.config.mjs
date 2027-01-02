import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

export default [{
  files: ["**/*.{ts,tsx}"],
  languageOptions: { parser: ts.parser },
  plugins: { "react-hooks": hooks, "@typescript-eslint": ts.plugin },
  rules: {
    "react-hooks/rules-of-hooks": "error",
    "no-dupe-else-if": "error",
    "no-duplicate-case": "error",
    "no-fallthrough": "error",
    "no-unreachable": "error",
    "no-unsafe-finally": "error",
    "no-async-promise-executor": "error",
    "no-constant-binary-expression": "error",
  },
}];
