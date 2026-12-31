/**
 * Prompt templates. Two constructs only:
 *   {{name}}                 replaced by the variable
 *   {{#name}} ... {{/name}}  kept only when the variable is non-empty
 * A variable the caller did not supply is an error, so a typo in a prompt file
 * is caught on first use instead of silently producing an empty section.
 */
export class TemplateError extends Error {}

const BLOCK = /\{\{#([a-zA-Z][\w]*)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
const VARIABLE = /\{\{([a-zA-Z][\w]*)\}\}/g;

export function templateVariables(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(/\{\{[#/]?([a-zA-Z][\w]*)\}\}/g)) names.add(match[1]!);
  return [...names];
}

export function renderTemplate(template: string, variables: Record<string, string>): string {
  const lookup = (name: string): string => {
    const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
    if (value === undefined) throw new TemplateError(`Prompt dùng biến {{${name}}} nhưng bước này không cung cấp. Các biến có sẵn: ${Object.keys(variables).join(", ")}.`);
    return value;
  };
  const withoutBlocks = template.replace(BLOCK, (_, name: string, inner: string) => (lookup(name).trim() ? inner : ""));
  const leftover = /\{\{[#/]([a-zA-Z][\w]*)\}\}/.exec(withoutBlocks);
  if (leftover) throw new TemplateError(`Khối {{#${leftover[1]}}} không có cặp đóng mở khớp nhau.`);
  return withoutBlocks.replace(VARIABLE, (_, name: string) => lookup(name)).replace(/\n{3,}/g, "\n\n").trim();
}
