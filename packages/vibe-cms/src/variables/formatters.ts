import type { ObjectSchema, ShapeInput, Shape } from "../schema/types.ts";
import * as v from "../schema/builders.ts";
import { validate } from "../schema/validate/index.ts";
import type { FormatStep, FormatterArgsInfo } from "./tokens.ts";

/** What a value is, for chaining formatters: each step takes what the one before it gave. */
export type ValueKind = "text" | "number" | "date" | "boolean";

/** What a formatter knows besides the value: the locale being read, and the site's defaults. */
export interface FormatContext {
  /** The locale the content is read in, after fallback. */
  locale: string,
  /** The site's currency (`formatting.currency` in the config), for `currency` without one. */
  currency: string,
  /** The site's time zone (`formatting.timeZone`), for dates and times without one. */
  timeZone?: string
}

/**
 * Turns a variable's value into what's shown, as a step in a use's chain (`currency`, then `upper`).
 * `format` runs on every read, so it must be synchronous, pure and cheap. See `vibe-cms docs variables`.
 */
export interface FormatterDefinition<A extends Shape = Shape> {
  /** Letters, digits, `_` and `-`. A plugin's formatters are named `<plugin>:<name>` in content. */
  name: string,
  /** Shown in the editor's formatter picker. */
  label: string,
  description?: string,
  /** The kinds of value it takes. */
  input: ValueKind | readonly ValueKind[],
  /** The kind of value it gives, which decides what can follow it. */
  output: ValueKind,
  /** Its arguments, built with `v` like widget options: the editor shows a form from them and writes are checked against them. */
  args?: ObjectSchema<A>,
  format(value: any, args: Partial<ShapeInput<A>>, context: FormatContext): string | number | boolean
}

/** Declares a formatter, for a plugin's `formatters` (or the config's). */
export function defineFormatter<const A extends Shape = {}>(definition: FormatterDefinition<A>): FormatterDefinition<A> {
  if(!/^[A-Za-z][\w-]*$/.test(definition.name)) throw new Error(`vibe-cms: formatter name "${definition.name}" must be letters, digits, _ and -, starting with a letter`);
  return definition;
}

/** A formatter as the registry holds it: its full name and the plugin it's from. */
export interface RegisteredFormatter extends FormatterDefinition<any> {
  /** The name content uses: `currency`, or `<plugin>:<name>`. */
  id: string,
  plugin?: string
}

function inputs(formatter: FormatterDefinition<any>): readonly ValueKind[] {
  return typeof formatter.input === "string" ? [formatter.input] : formatter.input;
}

/** Whether a formatter takes a kind of value. */
export function accepts(formatter: FormatterDefinition<any>, kind: ValueKind): boolean {
  return inputs(formatter).includes(kind);
}

// --- Built-ins -------------------------------------------------------------------------

function toDate(value: unknown): { date: Date, dateOnly: boolean } | undefined {
  if(typeof value !== "string" && typeof value !== "number") return undefined;
  const date = new Date(value);
  if(Number.isNaN(date.getTime())) return undefined;
  return { date, dateOnly: typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) };
}

function decimalsOf(decimals: number | undefined): Intl.NumberFormatOptions {
  return decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
}

const decimals = v.optional(v.number({ integer: true, min: 0, max: 6, label: "Decimals" }));
const compact = v.optional(v.boolean({ label: "Compact", description: "1.2K instead of 1,200" }));
const timeZone = v.optional(v.text({ label: "Time zone", description: "e.g. Europe/Paris. The site's own when empty" }));
const style = v.optional(v.enum(["short", "medium", "long", "full"], { label: "Style" }));

/** `yyyy-MM-dd`-style patterns, from the parts `Intl` gives for the locale and time zone. */
function formatPattern(date: Date, pattern: string, locale: string, timeZone: string | undefined): string {
  function parts(options: Intl.DateTimeFormatOptions) {
    return Object.fromEntries(new Intl.DateTimeFormat(locale, { ...options, timeZone }).formatToParts(date).map(p => [p.type, p.value]));
  }
  const numeric = parts({ year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const named = parts({ month: "long", weekday: "long" });
  const short = parts({ month: "short", weekday: "short" });
  function pad(s: string | undefined) {
    return (s ?? "").padStart(2, "0");
  }
  const tokens: Record<string, string> = {
    yyyy: numeric.year ?? "",
    yy: (numeric.year ?? "").slice(-2),
    MMMM: named.month ?? "",
    MMM: short.month ?? "",
    MM: pad(numeric.month),
    M: numeric.month ?? "",
    dd: pad(numeric.day),
    d: numeric.day ?? "",
    EEEE: named.weekday ?? "",
    EEE: short.weekday ?? "",
    HH: pad(numeric.hour),
    H: numeric.hour ?? "",
    mm: pad(numeric.minute),
    ss: pad(numeric.second)
  };
  return pattern.replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|EEE|HH|H|mm|ss/g, (match, quoted: string | undefined) => quoted ?? tokens[match] ?? match);
}

function dateZone(value: unknown, zone: string | undefined, context: FormatContext): { date: Date, timeZone: string | undefined } | undefined {
  const parsed = toDate(value);
  if(!parsed) return undefined;
  // A date without a time is that day everywhere, not midnight UTC moved into another zone.
  return { date: parsed.date, timeZone: parsed.dateOnly ? "UTC" : zone || context.timeZone };
}

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 3600e3], ["month", 30 * 24 * 3600e3], ["week", 7 * 24 * 3600e3], ["day", 24 * 3600e3], ["hour", 3600e3], ["minute", 60e3], ["second", 1e3]
];

/** The formatters every site has. */
export const builtinFormatters: ReadonlyArray<FormatterDefinition<any>> = [
  defineFormatter({
    name: "currency",
    label: "Currency",
    input: "number",
    output: "text",
    args: v.object({
      currency: v.optional(v.text({ label: "Currency", description: "ISO code like USD or EUR. The site's own when empty" })),
      decimals,
      show: v.optional(v.enum(["symbol", "code", "name"], { label: "Show", labels: { symbol: "Symbol ($)", code: "Code (USD)", name: "Name (US dollars)" } })),
      compact
    }),
    format: (value: number, args, context) => new Intl.NumberFormat(context.locale, {
      style: "currency",
      currency: args.currency || context.currency,
      currencyDisplay: args.show ?? "symbol",
      ...(args.compact ? { notation: "compact" } : {}),
      ...decimalsOf(args.decimals)
    }).format(value)
  }),
  defineFormatter({
    name: "percent",
    label: "Percent",
    input: "number",
    output: "text",
    args: v.object({
      decimals,
      scale: v.optional(v.enum(["fraction", "whole"], { label: "Stored as", labels: { fraction: "0–1 (0.25 is 25%)", whole: "0–100 (25 is 25%)" } }))
    }),
    format: (value: number, args, context) => new Intl.NumberFormat(context.locale, { style: "percent", ...decimalsOf(args.decimals) }).format(args.scale === "whole" ? value / 100 : value)
  }),
  defineFormatter({
    name: "number",
    label: "Number",
    input: "number",
    output: "text",
    args: v.object({
      decimals,
      compact,
      unit: v.optional(v.text({ label: "Unit", description: "A unit like kilometer or kilogram, or any text to put after the number" }))
    }),
    format: (value: number, args, context) => {
      const options: Intl.NumberFormatOptions = { ...decimalsOf(args.decimals), ...(args.compact ? { notation: "compact" } : {}) };
      if(args.unit) {
        try {
          return new Intl.NumberFormat(context.locale, { ...options, style: "unit", unit: args.unit, unitDisplay: "short" }).format(value);
        } catch {
          return `${new Intl.NumberFormat(context.locale, options).format(value)} ${args.unit}`;
        }
      }
      return new Intl.NumberFormat(context.locale, options).format(value);
    }
  }),
  defineFormatter({
    name: "date",
    label: "Date",
    input: "date",
    output: "text",
    args: v.object({ style, pattern: v.optional(v.text({ label: "Pattern", description: "Instead of a style: yyyy, MM, MMM, MMMM, dd, EEE, EEEE, HH, mm" })), timeZone }),
    format: (value: string, args, context) => {
      const at = dateZone(value, args.timeZone, context);
      if(!at) return String(value);
      if(args.pattern) return formatPattern(at.date, args.pattern, context.locale, at.timeZone);
      return new Intl.DateTimeFormat(context.locale, { dateStyle: args.style ?? "medium", timeZone: at.timeZone }).format(at.date);
    }
  }),
  defineFormatter({
    name: "time",
    label: "Time",
    input: "date",
    output: "text",
    args: v.object({ style, timeZone }),
    format: (value: string, args, context) => {
      const at = dateZone(value, args.timeZone, context);
      if(!at) return String(value);
      return new Intl.DateTimeFormat(context.locale, { timeStyle: args.style ?? "short", timeZone: at.timeZone }).format(at.date);
    }
  }),
  defineFormatter({
    name: "relative",
    label: "Relative time",
    description: "“in 3 days”, “2 months ago”, from when it's read",
    input: "date",
    output: "text",
    args: v.object({ style: v.optional(v.enum(["long", "short", "narrow"], { label: "Style" })) }),
    format: (value: string, args, context) => {
      const parsed = toDate(value);
      if(!parsed) return String(value);
      const diff = parsed.date.getTime() - Date.now();
      const [unit, ms] = RELATIVE_UNITS.find(([, size]) => Math.abs(diff) >= size) ?? ["second", 1e3];
      return new Intl.RelativeTimeFormat(context.locale, { numeric: "auto", style: args.style ?? "long" }).format(Math.round(diff / ms), unit);
    }
  }),
  defineFormatter({ name: "upper", label: "Uppercase", input: "text", output: "text", format: (value: string, _args, context) => value.toLocaleUpperCase(context.locale) }),
  defineFormatter({ name: "lower", label: "Lowercase", input: "text", output: "text", format: (value: string, _args, context) => value.toLocaleLowerCase(context.locale) }),
  defineFormatter({
    name: "title",
    label: "Title Case",
    input: "text",
    output: "text",
    format: (value: string, _args, context) => value.replace(/(^|[\s-])(\p{L})/gu, (_m, space: string, letter: string) => space + letter.toLocaleUpperCase(context.locale))
  }),
  defineFormatter({
    name: "truncate",
    label: "Truncate",
    input: "text",
    output: "text",
    args: v.object({
      length: v.number({ integer: true, min: 1, label: "Length", description: "Most characters, ellipsis included" }),
      ellipsis: v.optional(v.text({ label: "Ellipsis", description: "“…” when empty" }))
    }),
    format: (value: string, args) => {
      const chars = [...value];
      const length = args.length ?? chars.length;
      if(chars.length <= length) return value;
      const ellipsis = args.ellipsis ?? "…";
      return chars.slice(0, Math.max(0, length - [...ellipsis].length)).join("").trimEnd() + ellipsis;
    }
  }),
  defineFormatter({
    name: "plural",
    label: "Plural",
    description: "Words for one and for more, with # for the number: “# item”, “# items”",
    input: "number",
    output: "text",
    args: v.object({
      one: v.text({ label: "One", description: "e.g. # item" }),
      other: v.text({ label: "Other", description: "e.g. # items" })
    }),
    format: (value: number, args, context) => {
      const form = new Intl.PluralRules(context.locale).select(value) === "one" ? args.one : args.other;
      return (form ?? "#").replace(/#/g, new Intl.NumberFormat(context.locale).format(value));
    }
  })
];

// --- The registry --------------------------------------------------------------------

interface WithFormatters {
  plugins?: ReadonlyArray<{ name: string, formatters?: ReadonlyArray<FormatterDefinition<any>> }>
}

/** Every formatter a site's content can use, by the name content uses. */
export class FormatterRegistry implements FormatterArgsInfo {
  readonly byId = new Map<string, RegisteredFormatter>();

  constructor(config: WithFormatters) {
    for(const formatter of builtinFormatters) this.byId.set(formatter.name, { ...formatter, id: formatter.name });
    for(const plugin of config.plugins ?? []) {
      for(const formatter of plugin.formatters ?? []) {
        const id = `${plugin.name}:${formatter.name}`;
        this.byId.set(id, { ...formatter, id, plugin: plugin.name });
      }
    }
  }

  get(name: string): RegisteredFormatter | undefined {
    return this.byId.get(name);
  }

  all(): RegisteredFormatter[] {
    return [...this.byId.values()];
  }

  args(name: string): Array<{ name: string, type: string }> | undefined {
    const formatter = this.byId.get(name);
    if(!formatter) return undefined;
    const shape = (formatter.args?.shape ?? {}) as Shape;
    return Object.entries(shape).map(([key, schema]) => ({ name: key, type: schema.type === "optional" ? (schema as unknown as { inner: { type: string } }).inner.type : schema.type }));
  }

  /** What's wrong with a chain on a value of `kind`: an unknown formatter, one that can't take the value, bad arguments. */
  check(steps: readonly FormatStep[], kind: ValueKind): string[] {
    const problems: string[] = [];
    let current = kind;
    for(const step of steps) {
      const formatter = this.byId.get(step.name);
      if(!formatter) {
        problems.push(`Unknown formatter "${step.name}"`);
        return problems;
      }
      if(!accepts(formatter, current)) {
        problems.push(`"${step.name}" can't format ${current === "text" ? "text" : `a ${current}`}`);
        return problems;
      }
      if(formatter.args) {
        for(const issue of validate(formatter.args, step.args ?? {}).issues) problems.push(`${step.name}${issue.path.length ? ` ${issue.path.join(".")}` : ""}: ${issue.message}`);
      } else if(step.args && Object.keys(step.args).length) {
        problems.push(`"${step.name}" takes no arguments`);
      }
      current = formatter.output;
    }
    return problems;
  }

  /** The formatters that can follow a step giving `kind`. */
  following(kind: ValueKind): RegisteredFormatter[] {
    return this.all().filter(formatter => accepts(formatter, kind));
  }

  /**
   * Runs a chain. Never throws: a step that's unknown, can't take the value or fails is skipped, so a
   * config change never breaks reads.
   */
  apply(value: unknown, kind: ValueKind, steps: readonly FormatStep[], context: FormatContext): { value: unknown, kind: ValueKind } {
    let current = value;
    let currentKind = kind;
    for(const step of steps) {
      const formatter = this.byId.get(step.name);
      if(!formatter || !accepts(formatter, currentKind)) continue;
      try {
        current = formatter.format(current, step.args ?? {}, context);
        currentKind = formatter.output;
      } catch {
        // A bad argument, like an unknown currency code: leave the value as it was.
      }
    }
    return { value: current, kind: currentKind };
  }
}

const registries = new WeakMap<object, FormatterRegistry>();

/** The site's formatters: the built-ins and every plugin's. */
export function formatterRegistry(config: WithFormatters): FormatterRegistry {
  let registry = registries.get(config);
  if(!registry) {
    registry = new FormatterRegistry(config);
    registries.set(config, registry);
  }
  return registry;
}
