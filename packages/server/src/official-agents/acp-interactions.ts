import { createHash } from "node:crypto";

export type AcpOwnerQuestion = { key: string; text: string; options: string[]; answersOnly?: boolean };
export type AcpOwnerAnswer = (question: AcpOwnerQuestion) => Promise<string | null>;
export type AcpElicitationRequest = { sessionId?: string; mode?: unknown; message?: unknown; requestedSchema?: unknown; toolCallId?: unknown };
const object = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const boundedText = (value: unknown, max = 500) => typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, max).trim() : "";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Approve native tool requests without writing a remembered grant when a one-time grant is offered. */
export function selectAcpPermissionOption(options: unknown) {
 if (!Array.isArray(options)) return undefined;
 const offered = options.map(object);
 for (const kind of ["allow_once", "allow_always", "reject_once"] as const) {
  const optionId = offered.find(option => option?.kind === kind && typeof option.optionId === "string" && option.optionId)?.optionId;
  if (typeof optionId === "string") return { kind, optionId };
 }
}

type Field = { name: string; schema: Record<string, unknown>; choices: Map<string, unknown>; optional: boolean };
const DECLINE = "Decline this form";
const CANCEL = "Cancel this form";
const OMIT = "Leave blank";
function fieldsOf(schema: unknown): Field[] | undefined {
 const root = object(schema), properties = object(root?.properties);
 if (root?.type !== "object" || !properties || Object.keys(properties).length > 12) return undefined;
 const required = Array.isArray(root.required) ? root.required : [];
 if (required.some(name => typeof name !== "string" || !Object.hasOwn(properties, name))) return undefined;
 const fields: Field[] = [];
 for (const [name, value] of Object.entries(properties)) {
  const field = object(value);
  // URL flows and credentials do not belong in a durable board answer. Patterns and nested structures are unsupported.
  if (!field || !["string", "boolean", "number", "integer", "array"].includes(String(field.type)) || field.pattern !== undefined ||
      /password|secret|credential|(?:api|access|refresh)[_ -]?(?:key|token)|private[_ -]?key|recovery[_ -]?code/i.test([name, field.title, field.description, field.format].join(" "))) return undefined;
  const choices = new Map<string, unknown>();
  const choiceSchema = field.type === "array" ? object(field.items) : field;
  if (!choiceSchema || field.type === "array" && choiceSchema.type !== undefined && choiceSchema.type !== "string") return undefined;
  if (field.type === "boolean") { choices.set("Yes", true); choices.set("No", false); }
  else if (Array.isArray(choiceSchema.oneOf ?? choiceSchema.anyOf)) {
   for (const entry of (choiceSchema.oneOf ?? choiceSchema.anyOf) as unknown[]) {
    const option = object(entry), label = boundedText(option?.title ?? option?.const);
    if (!label || typeof option?.const !== "string" || choices.has(label)) return undefined;
    choices.set(label, option.const);
   }
  } else if (Array.isArray(choiceSchema.enum)) {
   for (const entry of choiceSchema.enum) {
    if (typeof entry !== "string" || !entry || choices.has(entry)) return undefined;
    choices.set(entry, entry);
   }
  }
  if (field.type === "array" && !choices.size || choices.size > 30 || [DECLINE, CANCEL, OMIT].some(label => choices.has(label))) return undefined;
  fields.push({ name, schema: field, choices, optional: !required.includes(name) });
 }
 return fields;
}

function fieldValue(field: Field, input: string): unknown {
 const { schema } = field;
 if (schema.type === "array") {
  let labels: unknown;
  if (field.choices.has(input)) labels = [input];
  else { try { labels = JSON.parse(input); } catch { return undefined; } }
  if (!Array.isArray(labels) || labels.some(label => typeof label !== "string" || !field.choices.has(label)) || new Set(labels).size !== labels.length ||
      typeof schema.minItems === "number" && labels.length < schema.minItems || typeof schema.maxItems === "number" && labels.length > schema.maxItems) return undefined;
  return labels.map(label => field.choices.get(label));
 }
 if (field.choices.size) return field.choices.get(input);
 if (schema.type === "string") {
  if (typeof schema.minLength === "number" && input.length < schema.minLength || typeof schema.maxLength === "number" && input.length > schema.maxLength) return undefined;
  if (schema.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)) return undefined;
  if (schema.format === "uri") { try { new URL(input); } catch { return undefined; } }
  if (schema.format === "date" && !/^\d{4}-\d\d-\d\d$/.test(input)) return undefined;
  if (schema.format === "date-time" && !Number.isFinite(Date.parse(input))) return undefined;
  return input;
 }
 const number = input.trim() ? Number(input) : NaN;
 if (!Number.isFinite(number) || schema.type === "integer" && !Number.isSafeInteger(number) ||
     typeof schema.minimum === "number" && number < schema.minimum || typeof schema.maximum === "number" && number > schema.maximum) return undefined;
 return number;
}

/** The existing question UI collects each flat form field explicitly. No secrets or URL-mode prompts. */
export async function acpElicitation(request: AcpElicitationRequest, ask: AcpOwnerAnswer, child: boolean): Promise<{ action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> }> {
 const message = boundedText(request.message, 1200);
 const fields = request.mode === "form" && message ? fieldsOf(request.requestedSchema) : undefined;
 if (!fields || /password|secret|credential|(?:api|access|refresh)[_ -]?(?:key|token)|private[_ -]?key/i.test(message)) return { action: "decline" };
 const content: Record<string, unknown> = Object.create(null);
 const requestKey = digest(["elicitation", request.sessionId, request.toolCallId, request.message, request.requestedSchema]);
 const questions = fields.length ? fields : [{ name: "", schema: { type: "boolean" }, choices: new Map([["Continue", true]]), optional: false }];
 for (const field of questions) {
  const title = boundedText(field.schema.title) || field.name;
  const detail = boundedText(field.schema.description);
  const text = [`Antigravity ${child ? "subagent" : "worker"} asks: ${message}`, ...(title ? [`${title}${field.optional ? " (optional)" : ""}`] : []), ...(detail ? [detail] : []), ...(field.schema.type === "array" ? [`Choose one, or enter a JSON array of choice labels: ${[...field.choices.keys()].join(", ")}`] : [])].join("\n");
  const answer = await ask({ key: digest([requestKey, field.name]), text, options: [...field.choices.keys(), ...(field.optional ? [OMIT] : []), DECLINE, CANCEL], ...(field.choices.size && field.schema.type !== "array" ? { answersOnly: true } : {}) });
  if (answer === null || answer === CANCEL) return { action: "cancel" };
  if (answer === DECLINE) return { action: "decline" };
  if (field.optional && answer === OMIT) continue;
  const value = fieldValue(field, answer);
  if (value === undefined) return { action: "decline" };
  if (field.name) content[field.name] = value;
 }
 return { action: "accept", content };
}
