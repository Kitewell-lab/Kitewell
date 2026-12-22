import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Linter } from "eslint";

function stringValue(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
}

function hasLiteralMessage(node) {
  if (!node) return false;
  if (node.type === "TemplateLiteral") return true;
  if (node.type === "Literal") return typeof node.value === "string";
  if (node.type === "ConditionalExpression") {
    return hasLiteralMessage(node.consequent) || hasLiteralMessage(node.alternate);
  }
  if (node.type === "LogicalExpression" || node.type === "BinaryExpression") {
    return hasLiteralMessage(node.left) || hasLiteralMessage(node.right);
  }
  return false;
}

export function inspectMessageSources(root, keys, dynamicKeys) {
  const used = new Set();
  const linter = new Linter({ cwd: root });
  const problems = [];
  for (const name of readdirSync(root, { recursive: true })) {
    if (!/\.(js|jsx)$/.test(name) || name.endsWith(".test.js") ||
      name.startsWith("i18n/") || name === "__App_check.jsx") continue;
    const filename = join(root, name);
    const source = readFileSync(filename, "utf8");
    const diagnostics = linter.verify(source, [{
      files: ["**/*.{js,jsx}"],
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: {
        catalogue: {
          rules: {
            usage: {
              create(context) {
                function record(node, key) {
                  if (!key) return;
                  used.add(key);
                  if (!keys.has(key)) context.report({ node, message: `Unknown message key ${key}` });
                }

                return {
                  Property(node) {
                    const key = stringValue(node.value);
                    if (key && /^(horizonOperation|horizonTransaction|operationName)\./.test(key)) {
                      record(node.value, key);
                    }
                  },
                  CallExpression(node) {
                    function recordKeys(expression) {
                      if (expression?.type === "ConditionalExpression") {
                        recordKeys(expression.consequent);
                        recordKeys(expression.alternate);
                        return;
                      }
                      record(expression, stringValue(expression));
                    }
                    const name = node.callee.name;
                    const first = node.arguments[0];
                    if (["t", "localizedText", "messageRef"].includes(name)) {
                      recordKeys(first);
                    }
                    if (name === "message") record(node.arguments[1], stringValue(node.arguments[1]));
                    if (name === "showToast" && hasLiteralMessage(first)) {
                      context.report({ node, message: "Use a catalogue message for toast text" });
                    }
                  },
                  VariableDeclarator(node) {
                    if (node.id.name?.endsWith("_CODE") && stringValue(node.init) &&
                        keys.has(`errors.${node.init.value}`)) {
                      record(node.init, `errors.${node.init.value}`);
                    }
                  },
                  NewExpression(node) {
                    if (node.callee.name === "AppError") {
                      const argument = node.arguments[0];
                      if (argument?.type === "ConditionalExpression") {
                        for (const branch of [argument.consequent, argument.alternate]) {
                          const code = stringValue(branch);
                          if (code) record(branch, `errors.${code}`);
                        }
                      }
                      const code = stringValue(argument);
                      if (code) record(argument, `errors.${code}`);
                    }
                    if (node.callee.name === "Error" && node.parent.type === "ThrowStatement" &&
                      hasLiteralMessage(node.arguments[0])) {
                      context.report({ node, message: "Use AppError for thrown message text" });
                    }
                  },
                  JSXOpeningElement(node) {
                    if (node.name.name !== "LocalizedMessage") return;
                    const id = node.attributes.find(({ name }) => name?.name === "id");
                    record(id, stringValue(id?.value));
                  },
                };
              },
            },
          },
        },
      },
      rules: { "catalogue/usage": "error" },
    }], filename);
    problems.push(...diagnostics.map(({line, message}) => `${relative(root, filename)}:${line} ${message}`));
  }
  const unused = [...keys].filter((key) => !used.has(key) && !dynamicKeys.has(key));
  return { problems, unused };
}
