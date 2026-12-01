import { z } from "zod";
import { base, router } from "../define.ts";

const locale = z.string().optional().describe("Language code; the site's default language when omitted");

const variablesList = base({
  summary: "List variables",
  description: "The site's variables (declared in vibe-cms.config.ts; the keys of an object variable listed too) and the read-only built-ins under `global` (`global.site.name`, `global.year`, `global.locale`). For each: its `key` (a dot path), `type`, JSON `schema`, your working copy's `value`, the live `published` one, and `text`, how `{{key}}` reads. `kind` is what it is inside text (`text`, `number`, `date`, `boolean`), or null for one that can only be bound to a whole field. In a locale other than the default, `inherited` is the default locale's value, used while this one is unset. `formatters` lists what uses can chain (`{{price | currency:USD,0}}`) with each one's `input`, `output` and `args` schema. In text fields a variable is written `{{key | formatter:arg,arg ?? \"fallback\"}}` (`\\{{` for the characters themselves); in rich text it's a `{ kind: \"var\", key, format: [{ name, args }], fallback }` node; a whole field is bound with `{ \"$var\": \"key\" }`.",
  readOnly: true
})
  .input(z.object({ locale }))
  .handler(({ context: { engine }, input }) => engine.listVariables(input.locale));

const variablesGet = base({
  summary: "Get a variable",
  description: "One variable by its key (`phone`, `office.address.city`, `global.year`), as `variables.list` describes it.",
  readOnly: true
})
  .input(z.object({ key: z.string().describe("The variable's dot path"), locale }))
  .handler(({ context: { engine }, input }) => engine.getVariable(input.key, input.locale));

const variablesSet = base({
  summary: "Set variables",
  description: "Sets variables' values in your copy of the variables document, unpublished until it's published like any document (`publish: true` does both). Every use shows the new value once it's live, with nothing else to publish. Keys are dot paths, so `office.address.city` sets one key of an object variable; null unsets a value, and in a translation that means using the default locale's again. The built-ins can't be set. Needs `variables` in the user's role. Returns the variables document, with any `issues`.",
  idempotent: true
})
  .input(z.object({
    values: z.record(z.string(), z.unknown()).describe("Variable key → value; null to unset"),
    locale,
    publish: z.boolean().optional().describe("Publish the variables too")
  }))
  .handler(({ context: { engine }, input }) => engine.setVariables(input));

const variablesUsage = base({
  summary: "Find where variables are used",
  description: "Where the site's variables are used, across documents you can read, live and in unpublished changes. `variables` maps each key to how many documents use it (`documents`) and how many live copies (`live`); `uses` lists each use with its document, field `path` and whether it's `live`. `unknown` lists uses of variables that don't exist (a typo, or one removed from the config) with a `suggestion`; `problems` lists other mistakes (a formatter that doesn't fit) and live fields a variable's current value makes invalid. With `keys`, `affected` lists the live documents a change to those variables shows in.",
  readOnly: true
})
  .input(z.object({ keys: z.array(z.string()).optional().describe("Variables about to change, for `affected`") }))
  .handler(({ context: { engine }, input }) => engine.variableUsage(input));

const variablesResolve = base({
  summary: "Fill in variables in text",
  description: "Text with its `{{…}}` variables filled in, the way a query returns it in a text field: live values, or your working copy's with `drafts`. For checking a use and its formatters before writing it.",
  readOnly: true
})
  .input(z.object({ text: z.string().max(10000), locale, drafts: z.boolean().optional() }))
  .handler(({ context: { engine }, input }) => engine.resolveText(input.text, { locale: input.locale, drafts: input.drafts }));

const variablesRename = base({
  summary: "Rename a variable's uses",
  description: "Changes every use of the variable `from` (and of its nested keys) to `to`, after a key is renamed in vibe-cms.config.ts: tokens in text, rich text nodes and bound fields. Each document is saved as your copy and republished only if it was live with no unpublished changes. `skipped` lists documents you can't edit, saves that failed, and uses only in other people's unpublished changes. If `from` is no longer declared, its stored value moves to `to` (unless `to` has one), listed in `values`. Run with `dryRun: true` first to see what would change. Needs `variables` in the user's role, and edit rights on the documents.",
  idempotent: true
})
  .input(z.object({
    from: z.string().describe("The old key, e.g. \"phoneNumber\""),
    to: z.string().describe("The key to use instead; must be declared"),
    dryRun: z.boolean().optional().describe("List what would change without changing anything")
  }))
  .handler(({ context: { engine }, input }) => engine.renameVariable(input));

export const variables = router({
  list: variablesList,
  get: variablesGet,
  set: variablesSet,
  usage: variablesUsage,
  resolve: variablesResolve,
  rename: variablesRename
});
