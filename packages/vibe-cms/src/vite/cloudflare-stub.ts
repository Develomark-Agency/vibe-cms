// What `cloudflare:*` imports resolve to in the editor build. Server code that
// imports them is stubbed out anyway; this only keeps the dependency optimizer
// (which doesn't run plugins, so it walks into packaged plugins' `.server` code
// and links against this) from failing on a missing export. Every `cloudflare:*`
// specifier lands here, so each runtime module's value exports are listed: add the
// name when the Workers runtime does. Nothing here runs in the editor.

// cloudflare:workers
export class DurableObject {}
export class WorkerEntrypoint {}
export class WorkflowEntrypoint {}
export abstract class WorkflowStep {}
export class RpcTarget {}
export class RpcStub {}
export const env = {};
export const exports = {};
export const cache = {};
export const tracing = {};
export function waitUntil(_promise: Promise<unknown>) {}
export function withEnv(_env: unknown, fn: () => unknown) { return fn(); }
export function withExports(_exports: unknown, fn: () => unknown) { return fn(); }
export function withEnvAndExports(_env: unknown, _exports: unknown, fn: () => unknown) { return fn(); }

// cloudflare:workflows
export class NonRetryableError extends Error {}

// cloudflare:sockets
export function connect(): never { throw new Error("cloudflare:sockets is not available in the editor"); }

// cloudflare:email
export class EmailMessage {}

// cloudflare:durable-objects
export function retryable<T>(fn: () => T) { return fn(); }

// cloudflare:node
export function httpServerHandler() { return {}; }
export function handleAsNodeRequest() {}
export function connectHandler() { return {}; }
export function handleAsNodeConnection() {}

// cloudflare:pipelines
export class PipelineTransformationEntrypoint {}

export default {};
