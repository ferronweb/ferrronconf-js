import type {
  Block,
  Config,
  Directive,
  HostBlock,
  HostLabels,
  HostPattern,
  MatchBlock,
  MatcherExpression,
  Operand,
  Operator,
  SnippetBlock,
  Statement,
  StringPart,
  Value,
} from "./types.js";
import { operatorToString } from "./types.js";

// ============================================================================
// Display / Serialization
// ============================================================================

/** Serialize a Config back to ferron.conf text format. */
export function display(config: Config): string {
  const parts: string[] = [];
  let first = true;
  for (const stmt of config.statements) {
    if (first) {
      first = false;
    } else {
      parts.push("\n\n");
    }
    parts.push(displayStatement(stmt));
  }
  return parts.join("");
}

function displayStatement(stmt: Statement): string {
  switch (stmt.kind) {
    case "directive":
      return displayDirective(stmt.data);
    case "hostBlock":
      return displayHostBlock(stmt.data);
    case "matchBlock":
      return displayMatchBlock(stmt.data);
    case "globalBlock":
      return displayBlock(stmt.data);
    case "snippetBlock":
      return displaySnippetBlock(stmt.data);
    case "comment":
      return `# ${stmt.text}`;
  }
}

function displayDirective(d: Directive): string {
  let s = d.name;
  for (const arg of d.args) {
    s += ` ${displayValue(arg)}`;
  }
  if (d.block !== null) {
    s += ` ${displayBlock(d.block)}`;
  }
  if (d.trailingComment !== null) {
    s += ` ${d.trailingComment}`;
  }
  return s;
}

function displayHostBlock(hb: HostBlock): string {
  const parts: string[] = [];
  for (let i = 0; i < hb.hosts.length; i++) {
    if (i > 0) {
      parts.push(", ");
    }
    parts.push(displayHostPattern(hb.hosts[i]));
  }
  let s = `${parts.join("")} ${displayBlock(hb.block)}`;
  if (hb.trailingComment !== null) {
    s += ` ${hb.trailingComment}`;
  }
  return s;
}

function displayMatchBlock(mb: MatchBlock): string {
  let s = `match ${mb.matcher} {\n`;
  for (const expr of mb.expressions) {
    s += `    ${displayMatcherExpression(expr)}\n`;
  }
  s += "}";
  if (mb.trailingComment !== null) {
    s += ` ${mb.trailingComment}`;
  }
  return s;
}

function displaySnippetBlock(sb: SnippetBlock): string {
  let s = `snippet ${sb.name} ${displayBlock(sb.block)}`;
  if (sb.trailingComment !== null) {
    s += ` ${sb.trailingComment}`;
  }
  return s;
}

function displayBlock(block: Block): string {
  const parts: string[] = [];
  for (const stmt of block.statements) {
    parts.push(`    ${displayStatement(stmt).replace(/\n/g, "\n    ")}\n`);
  }
  return `{\n${parts.join("")}}`;
}

function displayValue(val: Value): string {
  switch (val.kind) {
    case "string":
      return JSON.stringify(val.value);
    case "integer":
      return String(val.value);
    case "float":
      return String(val.value);
    case "boolean":
      return String(val.value);
    case "interpolated": {
      let s = '"';
      for (const part of val.parts) {
        if (part.kind === "literal") {
          s += escapeDebug(part.value);
        } else {
          s += `{{${part.path.join(".")}}}`;
        }
      }
      s += '"';
      return s;
    }
  }
}

function displayHostLabels(labels: HostLabels): string {
  switch (labels.kind) {
    case "hostname":
      return labels.labels.join(".");
    case "ipAddr":
      return labels.address;
    case "wildcard":
      return "*";
  }
}

function displayHostPattern(hp: HostPattern): string {
  let s = "";
  if (hp.protocol !== null) {
    s += `${hp.protocol} `;
  }
  s += displayHostLabels(hp.labels);
  if (hp.port !== null) {
    s += `:${hp.port}`;
  }
  return s;
}

function displayMatcherExpression(expr: MatcherExpression): string {
  return `${displayOperand(expr.left)} ${operatorToString(expr.operator)} ${displayOperand(expr.right)}`;
}

function displayOperand(op: Operand): string {
  switch (op.kind) {
    case "identifier":
      return op.path.join(".");
    case "string":
      return JSON.stringify(op.value);
    case "integer":
      return String(op.value);
    case "float":
      return String(op.value);
  }
}

/** Escape a string for display (like Rust's escape_debug). */
function escapeDebug(s: string): string {
  let result = "";
  for (const c of s) {
    switch (c) {
      case "\n":
        result += "\\n";
        break;
      case "\r":
        result += "\\r";
        break;
      case "\t":
        result += "\\t";
        break;
      case "\\":
        result += "\\\\";
        break;
      case '"':
        result += '\\"';
        break;
      default:
        result += c;
    }
  }
  return result;
}
