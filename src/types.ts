import type { Span } from "./span.js";

export type { Span } from "./span.js";

// ============================================================================
// Value types
// ============================================================================

/** A part of an interpolated string. */
export type StringPart =
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "expression"; readonly path: readonly string[] };

/** A value in a directive argument or expression operand. */
export type Value =
  | { readonly kind: "string"; readonly value: string; readonly span: Span }
  | { readonly kind: "integer"; readonly value: number; readonly span: Span }
  | { readonly kind: "float"; readonly value: number; readonly span: Span }
  | { readonly kind: "boolean"; readonly value: boolean; readonly span: Span }
  | { readonly kind: "interpolated"; readonly parts: readonly StringPart[]; readonly span: Span };

// ============================================================================
// Host types
// ============================================================================

/** The type of host label in a host pattern. */
export type HostLabels =
  | { readonly kind: "hostname"; readonly labels: readonly string[] }
  | { readonly kind: "ipAddr"; readonly address: string }
  | { readonly kind: "wildcard" };

/** A host pattern in a host block. */
export type HostPattern = {
  readonly labels: HostLabels;
  readonly port: number | null;
  readonly protocol: string | null;
  readonly span: Span;
};

// ============================================================================
// Match types
// ============================================================================

/** A comparison operator in a matcher expression. */
export type OperatorKind = "eq" | "notEq" | "regex" | "notRegex" | "in";

export type Operator = {
  readonly kind: OperatorKind;
  readonly span: Span;
};

/** An operand in a matcher expression. */
export type Operand =
  | { readonly kind: "identifier"; readonly path: readonly string[]; readonly span: Span }
  | { readonly kind: "string"; readonly value: string; readonly span: Span }
  | { readonly kind: "integer"; readonly value: number; readonly span: Span }
  | { readonly kind: "float"; readonly value: number; readonly span: Span };

/** An expression in a match block. */
export type MatcherExpression = {
  readonly left: Operand;
  readonly operator: Operator;
  readonly right: Operand;
  readonly span: Span;
};

/** A conditional match block. */
export type MatchBlock = {
  readonly matcher: string;
  readonly expressions: readonly MatcherExpression[];
  readonly span: Span;
  readonly trailingComment: string | null;
};

// ============================================================================
// Block types
// ============================================================================

/** A block of nested statements enclosed in braces. */
export type Block = {
  readonly statements: readonly Statement[];
  readonly span: Span;
  readonly trailingComments: ReadonlyMap<number, string>;
  readonly blankLinesBefore: ReadonlyMap<number, number>;
};

// ============================================================================
// Statement types
// ============================================================================

/** A configuration directive with a name, optional arguments, and optional nested block. */
export type Directive = {
  readonly name: string;
  readonly args: readonly Value[];
  readonly block: Block | null;
  readonly span: Span;
  readonly trailingComment: string | null;
};

/** A host-specific configuration block. */
export type HostBlock = {
  readonly hosts: readonly HostPattern[];
  readonly block: Block;
  readonly span: Span;
  readonly trailingComment: string | null;
};

/** A reusable configuration snippet definition. */
export type SnippetBlock = {
  readonly name: string;
  readonly block: Block;
  readonly span: Span;
  readonly trailingComment: string | null;
};

/** A statement in the configuration file. */
export type Statement =
  | { readonly kind: "directive"; readonly data: Directive }
  | { readonly kind: "hostBlock"; readonly data: HostBlock }
  | { readonly kind: "matchBlock"; readonly data: MatchBlock }
  | { readonly kind: "globalBlock"; readonly data: Block }
  | { readonly kind: "snippetBlock"; readonly data: SnippetBlock }
  | { readonly kind: "comment"; readonly text: string; readonly span: Span };

// ============================================================================
// Root type
// ============================================================================

/** The root AST node representing a complete ferron.conf configuration file. */
export type Config = {
  readonly statements: readonly Statement[];
  readonly trailingComments: ReadonlyMap<number, string>;
  readonly blankLinesBefore: ReadonlyMap<number, number>;
};

// ============================================================================
// Parse error
// ============================================================================

/** A parse error with message and source location. */
export class ParseError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(`Parse error at line ${span.line}, column ${span.column}: ${message}`);
    this.name = "ParseError";
    this.span = span;
  }
}

// ============================================================================
// Helper functions for AST navigation
// ============================================================================

/** Get the span of a statement. */
export function statementSpan(stmt: Statement): Span {
  switch (stmt.kind) {
    case "directive":
      return stmt.data.span;
    case "hostBlock":
      return stmt.data.span;
    case "matchBlock":
      return stmt.data.span;
    case "globalBlock":
      return stmt.data.span;
    case "snippetBlock":
      return stmt.data.span;
    case "comment":
      return stmt.span;
  }
}

/** Get the trailing comment of a statement, if any. */
export function getTrailingComment(stmt: Statement): string | null {
  switch (stmt.kind) {
    case "directive":
      return stmt.data.trailingComment;
    case "hostBlock":
      return stmt.data.trailingComment;
    case "matchBlock":
      return stmt.data.trailingComment;
    case "globalBlock":
      return null;
    case "snippetBlock":
      return stmt.data.trailingComment;
    case "comment":
      return null;
  }
}

/** Find all directives with the given name in a config. */
export function findDirectives(config: Config, name: string): Directive[] {
  return config.statements
    .filter(
      (s): s is { kind: "directive"; data: Directive } =>
        s.kind === "directive" && s.data.name === name,
    )
    .map((s) => s.data);
}

/** Find all host blocks in a config. */
export function findHostBlocks(config: Config): HostBlock[] {
  return config.statements
    .filter((s): s is { kind: "hostBlock"; data: HostBlock } => s.kind === "hostBlock")
    .map((s) => s.data);
}

/** Find all match blocks in a config. */
export function findMatchBlocks(config: Config): MatchBlock[] {
  return config.statements
    .filter((s): s is { kind: "matchBlock"; data: MatchBlock } => s.kind === "matchBlock")
    .map((s) => s.data);
}

/** Find the first directive with the given name in a block. */
export function findDirectiveInBlock(block: Block, name: string): Directive | undefined {
  for (const stmt of block.statements) {
    if (stmt.kind === "directive" && stmt.data.name === name) {
      return stmt.data;
    }
  }
  return undefined;
}

/** Find all directives with the given name in a block. */
export function findDirectivesInBlock(block: Block, name: string): Directive[] {
  return block.statements
    .filter(
      (s): s is { kind: "directive"; data: Directive } =>
        s.kind === "directive" && s.data.name === name,
    )
    .map((s) => s.data);
}

/** Get the string argument at the given index. */
export function getStringArg(directive: Directive, index: number): string | undefined {
  const arg = directive.args[index];
  if (arg?.kind === "string") return arg.value;
  return undefined;
}

/** Get the integer argument at the given index. */
export function getIntegerArg(directive: Directive, index: number): number | undefined {
  const arg = directive.args[index];
  if (arg?.kind === "integer") return arg.value;
  return undefined;
}

/** Get the boolean argument at the given index. */
export function getBooleanArg(directive: Directive, index: number): boolean | undefined {
  const arg = directive.args[index];
  if (arg?.kind === "boolean") return arg.value;
  return undefined;
}

/** Check if a statement is a comment. */
export function isComment(stmt: Statement): boolean {
  return stmt.kind === "comment";
}

// ============================================================================
// Operator helpers
// ============================================================================

/** Returns the string representation of an operator. */
export function operatorToString(op: Operator): string {
  switch (op.kind) {
    case "eq":
      return "==";
    case "notEq":
      return "!=";
    case "regex":
      return "~";
    case "notRegex":
      return "!~";
    case "in":
      return "in";
  }
}

/** Returns true if this is a comparison operator (== or !=). */
export function isComparison(op: Operator): boolean {
  return op.kind === "eq" || op.kind === "notEq";
}

/** Returns true if this is a regex operator (~ or !~). */
export function isRegexOp(op: Operator): boolean {
  return op.kind === "regex" || op.kind === "notRegex";
}

// ============================================================================
// HostLabels helpers
// ============================================================================

/** Converts HostLabels to their string representation. */
export function hostLabelsToString(labels: HostLabels): string {
  switch (labels.kind) {
    case "hostname":
      return labels.labels.join(".");
    case "ipAddr":
      return labels.address;
    case "wildcard":
      return "*";
  }
}

/** Returns the host pattern as a string (without protocol). */
export function hostPatternToString(hp: HostPattern): string {
  let pattern = hostLabelsToString(hp.labels);
  if (hp.port !== null) {
    pattern += `:${hp.port}`;
  }
  return pattern;
}

/** Returns the full host pattern including the protocol. */
export function hostPatternToFullString(hp: HostPattern): string {
  let pattern = "";
  if (hp.protocol !== null) {
    pattern += `${hp.protocol} `;
  }
  pattern += hostPatternToString(hp);
  return pattern;
}

// ============================================================================
// MatcherExpression helpers
// ============================================================================

/** Returns true if this is an equality (==) expression. */
export function isEquality(expr: MatcherExpression): boolean {
  return expr.operator.kind === "eq";
}

/** Returns true if this is an inequality (!=) expression. */
export function isInequality(expr: MatcherExpression): boolean {
  return expr.operator.kind === "notEq";
}

/** Returns true if this is a regex (~ or !~) expression. */
export function isRegexExpr(expr: MatcherExpression): boolean {
  return expr.operator.kind === "regex" || expr.operator.kind === "notRegex";
}

// ============================================================================
// Operand helpers
// ============================================================================

/** Attempts to extract this operand as a string. */
export function operandAsString(op: Operand): string | undefined {
  return op.kind === "string" ? op.value : undefined;
}

/** Attempts to extract this operand as an identifier path. */
export function operandAsIdentifier(op: Operand): readonly string[] | undefined {
  return op.kind === "identifier" ? op.path : undefined;
}

/** Attempts to extract this operand as an integer. */
export function operandAsInteger(op: Operand): number | undefined {
  return op.kind === "integer" ? op.value : undefined;
}

/** Attempts to extract this operand as a float. */
export function operandAsFloat(op: Operand): number | undefined {
  return op.kind === "float" ? op.value : undefined;
}

// ============================================================================
// Value helpers
// ============================================================================

/** Attempts to extract this value as a string. */
export function valueAsString(val: Value): string | undefined {
  return val.kind === "string" ? val.value : undefined;
}

/** Attempts to extract this value as an interpolated string. */
export function valueAsInterpolatedString(val: Value): readonly StringPart[] | undefined {
  return val.kind === "interpolated" ? val.parts : undefined;
}

/** Attempts to extract this value as an integer. */
export function valueAsInteger(val: Value): number | undefined {
  return val.kind === "integer" ? val.value : undefined;
}

/** Attempts to extract this value as a float. */
export function valueAsFloat(val: Value): number | undefined {
  return val.kind === "float" ? val.value : undefined;
}

/** Attempts to extract this value as a boolean. */
export function valueAsBoolean(val: Value): boolean | undefined {
  return val.kind === "boolean" ? val.value : undefined;
}

// ============================================================================
// StringPart helpers
// ============================================================================

/** Converts a StringPart back to its source representation. */
export function stringPartToString(part: StringPart): string {
  if (part.kind === "literal") return part.value;
  return `{{${part.path.join(".")}}}`;
}

// ============================================================================
// HostBlock helpers
// ============================================================================

/** Returns all host patterns as full strings. */
export function getHostPatterns(hb: HostBlock): string[] {
  return hb.hosts.map((hp) => hostPatternToFullString(hp));
}

/** Checks if this host block matches a specific host. */
export function matchesHost(hb: HostBlock, host: string): boolean {
  return hb.hosts.some((hp) => hostPatternToString(hp) === host);
}
