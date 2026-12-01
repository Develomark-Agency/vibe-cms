/**
 * The plain-text form of a variable use: `{{pricingFrom | currency:USD,0 ?? "from $79"}}`. Text fields
 * store it inside their string; rich text stores the same use as a `var` node. `\{{` writes the
 * characters literally. One parser and serializer for both, used by the engine, the editor and agents.
 */

/** One formatter in a use's chain, with its arguments by name. */
export interface FormatStep {
  name: string,
  args?: Record<string, string | number | boolean>
}

/** A variable used in content: which one, how to format it, and what to show when it's empty. */
export interface VariableUse {
  /** Dot path into the site's variables: `phone`, `office.address.city`, `global.year`. */
  key: string,
  format?: FormatStep[],
  /** Shown when the variable has no value. Nothing by default. */
  fallback?: string
}

/** A piece of parsed text: literal text, or a variable use with the token it came from. */
export type TemplatePart = string | { use: VariableUse, raw: string };

/** What the parser needs to know about formatters: names with a `:` in them, and the order of their arguments. */
export interface FormatterArgsInfo {
  /** Argument names in declared order, for positional arguments, and their types for reading them. */
  args(name: string): Array<{ name: string, type: string }> | undefined
}

const KEY = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;

/** Whether a string is a variable key: dot-separated identifiers. */
export function isVariableKey(key: string): boolean {
  return KEY.test(key);
}

/** Whether a string has anything a resolver would change: a token, or an escaped `\{{`. */
export function hasTokens(text: string): boolean {
  return text.includes("{{");
}

/**
 * Splits text into literal pieces and variable uses. `{{…}}` that isn't a use (no valid key) stays
 * literal text, as does an unclosed `{{`. `\{{` becomes a literal `{{`.
 */
export function parseTemplate(text: string, formatters?: FormatterArgsInfo): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let literal = "";
  let i = 0;
  while(i < text.length) {
    if(text.startsWith("\\{{", i)) {
      literal += "{{";
      i += 3;
      continue;
    }
    if(text.startsWith("{{", i)) {
      const end = closing(text, i + 2);
      if(end !== -1) {
        const raw = text.slice(i, end + 2);
        const use = parseUse(text.slice(i + 2, end), formatters);
        if(use) {
          if(literal) parts.push(literal);
          literal = "";
          parts.push({ use, raw });
          i = end + 2;
          continue;
        }
      }
    }
    literal += text[i];
    i++;
  }
  if(literal) parts.push(literal);
  return parts;
}

/** Where the `}}` closing a token starts, skipping quoted strings; -1 when there's none. */
function closing(text: string, from: number): number {
  let quoted = false;
  for(let i = from; i < text.length; i++) {
    const char = text[i];
    if(quoted) {
      if(char === "\\") i++;
      else if(char === "\"") quoted = false;
    } else if(char === "\"") {
      quoted = true;
    } else if(char === "{" && text[i + 1] === "{") {
      // A new token starts before this one closed: this one isn't a token.
      return -1;
    } else if(char === "}" && text[i + 1] === "}") {
      return i;
    }
  }
  return -1;
}

/** Reads a token's inside (`key | fmt:a,b ?? fallback`); undefined when it isn't a variable use. */
export function parseUse(body: string, formatters?: FormatterArgsInfo): VariableUse | undefined {
  const reader = new Reader(body);
  reader.space();
  const key = reader.match(/[A-Za-z_][\w.]*/);
  if(!key || !KEY.test(key)) return undefined;
  const use: VariableUse = { key };
  const format: FormatStep[] = [];
  for(;;) {
    reader.space();
    if(reader.done()) break;
    if(reader.take("??")) {
      reader.space();
      const fallback = reader.peek() === "\"" ? reader.quoted() : reader.rest().trim();
      if(fallback === undefined) return undefined;
      use.fallback = fallback;
      reader.space();
      if(!reader.done()) return undefined;
      break;
    }
    if(!reader.take("|")) return undefined;
    reader.space();
    const step = readStep(reader, formatters);
    if(!step) return undefined;
    format.push(step);
  }
  if(format.length) use.format = format;
  return use;
}

function readStep(reader: Reader, formatters?: FormatterArgsInfo): FormatStep | undefined {
  let name = reader.match(/[@\w/.-]+/);
  if(!name) return undefined;
  // `plugin:name` is one formatter when the registry knows it (or it's scoped like `@acme/phone:intl`),
  // and otherwise the `:` starts the arguments.
  const save = reader.pos;
  if(reader.take(":")) {
    const rest = reader.match(/[A-Za-z_][\w-]*/);
    const joined = rest ? `${name}:${rest}` : undefined;
    const atBoundary = reader.done() || /[\s|:?]/.test(reader.peek() ?? "");
    if(joined && atBoundary && (formatters?.args(joined) || name.startsWith("@"))) name = joined;
    else reader.pos = save;
  }
  const positional: string[] = [];
  const named: Record<string, string> = {};
  if(reader.take(":")) {
    do {
      reader.space();
      const save = reader.pos;
      const argName = reader.match(/[A-Za-z_]\w*/);
      if(argName && reader.take("=")) {
        const value = readValue(reader);
        if(value === undefined) return undefined;
        named[argName] = value;
      } else {
        reader.pos = save;
        const value = readValue(reader);
        if(value === undefined) return undefined;
        positional.push(value);
      }
      reader.space();
    } while(reader.take(","));
  }
  const args = typedArgs(name, positional, named, formatters);
  return Object.keys(args).length ? { name, args } : { name };
}

function readValue(reader: Reader): string | undefined {
  if(reader.peek() === "\"") return reader.quoted();
  return reader.match(/(?:[^\s,|"?]|\?(?!\?))*/) ?? "";
}

/** Positional arguments named by the formatter's declared order, and every value read as its declared type. */
function typedArgs(name: string, positional: string[], named: Record<string, string>, formatters?: FormatterArgsInfo): Record<string, string | number | boolean> {
  const declared = formatters?.args(name);
  const out: Record<string, string | number | boolean> = {};
  positional.forEach((value, i) => {
    out[declared?.[i]?.name ?? String(i)] = value;
  });
  Object.assign(out, named);
  for(const [key, value] of Object.entries(out)) {
    if(value === "" && !named[key]) {
      delete out[key];
      continue;
    }
    const type = declared?.find(arg => arg.name === key)?.type;
    out[key] = coerce(String(value), type);
  }
  return out;
}

function coerce(value: string, type: string | undefined): string | number | boolean {
  if(type === "number") {
    const n = Number(value);
    return value.trim() !== "" && Number.isFinite(n) ? n : value;
  }
  if(type === "boolean") return value === "true" ? true : value === "false" ? false : value;
  return value;
}

class Reader {
  pos = 0;
  constructor(readonly text: string) {}
  done() {
    return this.pos >= this.text.length;
  }
  peek(): string | undefined {
    return this.text[this.pos];
  }
  space() {
    while(!this.done() && /\s/.test(this.text[this.pos]!)) this.pos++;
  }
  take(literal: string): boolean {
    if(!this.text.startsWith(literal, this.pos)) return false;
    this.pos += literal.length;
    return true;
  }
  match(pattern: RegExp): string | undefined {
    const sticky = new RegExp(pattern.source, "y");
    sticky.lastIndex = this.pos;
    const found = sticky.exec(this.text);
    if(!found) return undefined;
    this.pos += found[0].length;
    return found[0];
  }
  rest(): string {
    const rest = this.text.slice(this.pos);
    this.pos = this.text.length;
    return rest;
  }
  quoted(): string | undefined {
    const found = this.match(/"(?:[^"\\]|\\.)*"/);
    if(found === undefined) return undefined;
    try {
      return JSON.parse(found) as string;
    } catch {
      return undefined;
    }
  }
}

// --- Writing ---------------------------------------------------------------

/** Literal text as a text field stores it: `{{` escaped so it isn't read as a variable. */
export function escapeText(text: string): string {
  return text.replace(/\{\{/g, "\\{{");
}

function argValue(value: string | number | boolean): string {
  if(typeof value !== "string") return String(value);
  return /^[^\s,|"=?{}\\:]+$/.test(value) ? value : JSON.stringify(value);
}

/** A use as a token: `{{pricingFrom | currency:USD,0 ?? "from $79"}}`. Arguments go by position where they can. */
export function serializeUse(use: VariableUse, formatters?: FormatterArgsInfo): string {
  let out = use.key;
  for(const step of use.format ?? []) {
    out += ` | ${step.name}`;
    const entries = Object.entries(step.args ?? {});
    if(!entries.length) continue;
    const declared = formatters?.args(step.name) ?? [];
    const values: string[] = [];
    const remaining = new Map(entries);
    // Positional while the arguments follow the declared order with no gaps.
    for(const arg of declared) {
      if(!remaining.has(arg.name)) break;
      values.push(argValue(remaining.get(arg.name)!));
      remaining.delete(arg.name);
    }
    for(const [name, value] of remaining) values.push(`${name}=${argValue(value)}`);
    out += `:${values.join(",")}`;
  }
  if(use.fallback !== undefined && use.fallback !== "") out += ` ?? ${JSON.stringify(use.fallback)}`;
  return `{{${out}}}`;
}

/** Parts back into a text field's string: the inverse of {@link parseTemplate}. */
export function serializeTemplate(parts: TemplatePart[], formatters?: FormatterArgsInfo): string {
  return parts.map(part => (typeof part === "string" ? escapeText(part) : serializeUse(part.use, formatters))).join("");
}
