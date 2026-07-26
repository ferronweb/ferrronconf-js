import type { Token, TokenKind } from "./lexer.js";
import { Lexer, LexerError } from "./lexer.js";
import type { Span } from "./span.js";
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
import { ParseError } from "./types.js";

// ============================================================================
// Token helpers
// ============================================================================

function tokenHasValue(kind: TokenKind): kind is Extract<TokenKind, { value: string }> {
  return (
    kind.type === "identifier" ||
    kind.type === "number" ||
    kind.type === "stringQuoted" ||
    kind.type === "stringRaw" ||
    kind.type === "stringBare" ||
    kind.type === "boolean" ||
    kind.type === "comment" ||
    kind.type === "trailingComment"
  );
}

function tokenText(token: Token): string {
  const k = token.kind;
  if (tokenHasValue(k)) {
    return k.value;
  }
  throw new ParseError(`Missing token text for ${k.type}`, token.span);
}

// ============================================================================
// Parser
// ============================================================================

class Parser {
  private tokens: Token[];
  private pos: number;
  private blankLineCounts: number[];

  constructor(tokens: Token[], blankLineCounts: number[]) {
    this.tokens = tokens;
    this.pos = 0;
    this.blankLineCounts = blankLineCounts;
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private advance(): Token {
    this.pos++;
    return this.tokens[this.pos - 1];
  }

  private advanceOwned(): Token {
    const token = this.tokens[this.pos];
    this.pos++;
    return token;
  }

  private skipIgnorableTokens(): void {
    while (this.peek().kind.type === "comment" || this.peek().kind.type === "semicolon") {
      this.advance();
    }
  }

  private collectCommentStatements(): Statement[] {
    const comments: Statement[] = [];
    while (this.peek().kind.type === "comment") {
      const token = this.advanceOwned();
      const text = tokenText(token);
      comments.push({ kind: "comment", text, span: token.span });
    }
    return comments;
  }

  private consumeTrailingComment(): string | null {
    if (this.peek().kind.type === "trailingComment") {
      const token = this.advanceOwned();
      return tokenText(token);
    }
    return null;
  }

  private check(type: TokenKind["type"]): boolean {
    return this.peek().kind.type === type;
  }

  private blankLinesBeforeCurrent(): number {
    return this.blankLineCounts[this.pos] ?? 0;
  }

  private parseInteger(text: string, span: Span): number {
    const n = Number.parseInt(text, 10);
    if (Number.isNaN(n)) {
      throw new ParseError("Invalid number", span);
    }
    return n;
  }

  private parseDecimal(
    integer: number,
    decimalText: string,
    negative: boolean,
    span: Span,
  ): number {
    const decimal = this.parseInteger(decimalText, span);
    const number = integer + decimal / 10 ** decimalText.length;
    return negative ? -number : number;
  }

  private parseNumberLiteral(
    integerText: string,
    span: Span,
  ): { kind: "integer"; value: number } | { kind: "float"; value: number } {
    let negative = false;
    let digits = integerText;
    if (digits.startsWith("-")) {
      negative = true;
      digits = digits.slice(1);
    } else if (digits.startsWith("+")) {
      digits = digits.slice(1);
    }
    const integer = this.parseInteger(digits, span);

    const peekKind = this.peek().kind;
    if (peekKind.type === "stringBare" && peekKind.value.startsWith(".")) {
      const rest = peekKind.value.slice(1);
      if ([...rest].every((c) => c >= "0" && c <= "9")) {
        const token = this.advanceOwned();
        const decimalText = tokenText(token).slice(1);
        const number = this.parseDecimal(integer, decimalText, negative, token.span);
        return { kind: "float", value: number };
      }
      return {
        kind: "integer",
        value: negative ? -integer : integer,
      };
    }

    return {
      kind: "integer",
      value: negative ? -integer : integer,
    };
  }

  private isValueStart(): boolean {
    const t = this.peek().kind.type;
    return (
      t === "stringBare" ||
      t === "stringQuoted" ||
      t === "stringRaw" ||
      t === "number" ||
      t === "boolean" ||
      t === "interpStart" ||
      t === "lBracket"
    );
  }

  private expect(type: TokenKind["type"]): void {
    if (this.check(type)) {
      this.advance();
    } else {
      throw new ParseError(`Expected ${type}, got ${this.peek().kind.type}`, this.peek().span);
    }
  }

  private expectIdentifier(): string {
    const token = this.advanceOwned();
    if (token.kind.type === "identifier") {
      return token.kind.value;
    }
    throw new ParseError(`Expected identifier, got ${token.kind.type}`, token.span);
  }

  private parseOperator(): Operator {
    const token = this.advance();
    const span = token.span;

    switch (token.kind.type) {
      case "opEq":
        return { kind: "eq", span };
      case "opNeq":
        return { kind: "notEq", span };
      case "opRegex":
        return { kind: "regex", span };
      case "opNotRegex":
        return { kind: "notRegex", span };
      case "identifier":
        if (token.kind.value === "in") {
          return { kind: "in", span };
        }
        break;
      case "stringBare":
        if (token.kind.value === "in") {
          return { kind: "in", span };
        }
        break;
    }

    throw new ParseError("Invalid operator", span);
  }

  private parseOperand(): Operand {
    const token = this.advanceOwned();
    const span = token.span;

    switch (token.kind.type) {
      case "identifier": {
        const group: string[] = [token.kind.value];

        while (true) {
          const peekKind = this.peek().kind;
          if (peekKind.type !== "stringBare" || !peekKind.value.startsWith(".")) break;
          const t = this.advanceOwned();
          const lexeme = tokenText(t);
          for (const part of lexeme.split(".")) {
            if (part.length > 0) {
              group.push(part);
            }
          }
        }

        return { kind: "identifier", path: group, span };
      }

      case "stringBare":
      case "stringQuoted":
      case "stringRaw":
        return { kind: "string", value: tokenText(token), span };

      case "number": {
        const integerText = tokenText(token);
        const result = this.parseNumberLiteral(integerText, span);
        if (result.kind === "integer") {
          return { kind: "integer", value: result.value, span };
        }
        return { kind: "float", value: result.value, span };
      }

      default:
        throw new ParseError("Invalid operand", span);
    }
  }

  private parseMatchExpression(): MatcherExpression {
    this.skipIgnorableTokens();

    const left = this.parseOperand();
    const operator = this.parseOperator();
    const right = this.parseOperand();

    return { left, operator, right, span: left.span };
  }

  private parseMatchBlock(): MatchBlock {
    const startSpan = this.peek().span;
    this.expect("match");

    const matcher = this.expectIdentifier();
    const expressions: MatcherExpression[] = [];

    this.expect("lBrace");

    while (!this.check("rBrace") && !this.check("eof")) {
      expressions.push(this.parseMatchExpression());
    }

    this.expect("rBrace");

    return {
      matcher,
      expressions,
      span: startSpan,
      trailingComment: null,
    };
  }

  private parseSnippetBlock(): SnippetBlock {
    const startSpan = this.peek().span;
    this.expect("snippet");

    const name = this.expectIdentifier();
    const block = this.parseBlock();

    return { name, block, span: startSpan, trailingComment: null };
  }

  private parseBlock(): Block {
    const startSpan = this.peek().span;
    this.expect("lBrace");

    const statements: Statement[] = [];
    const trailingComments = new Map<number, string>();
    const blankLinesBefore = new Map<number, number>();

    while (!this.check("rBrace") && !this.check("eof")) {
      const blank = this.blankLinesBeforeCurrent();
      const stmts = this.parseStatement(false);
      for (let i = 0; i < stmts.length; i++) {
        const idx = statements.length;
        if (blank > 0 && i === 0) {
          blankLinesBefore.set(idx, blank);
        }
        const tc = getTrailingCommentFromStatement(stmts[i]);
        if (tc !== null) {
          trailingComments.set(idx, tc);
        }
        statements.push(stmts[i]);
      }
    }

    this.expect("rBrace");

    return { statements, span: startSpan, trailingComments, blankLinesBefore };
  }

  private parseStringWithInterpolation(input: string, span: Span): Value {
    const parts: StringPart[] = [];
    const bytes = [...input];
    let cursor = 0;
    let literalStart = 0;

    while (cursor + 1 < bytes.length) {
      if (bytes[cursor] === "{" && bytes[cursor + 1] === "{") {
        if (literalStart < cursor) {
          parts.push({ kind: "literal", value: input.slice(literalStart, cursor) });
        }

        const exprStart = cursor + 2;
        cursor = exprStart;

        while (cursor + 1 < bytes.length && !(bytes[cursor] === "}" && bytes[cursor + 1] === "}")) {
          cursor++;
        }

        if (cursor + 1 >= bytes.length) {
          throw new ParseError(
            `Expected {{ ... }} pair, got ${JSON.stringify(input.slice(exprStart - 2))}`,
            span,
          );
        }

        const expr = input
          .slice(exprStart, cursor)
          .trim()
          .split(".")
          .filter((s) => s.length > 0);
        parts.push({ kind: "expression", path: expr });

        cursor += 2;
        literalStart = cursor;
      } else {
        cursor++;
      }
    }

    if (parts.length === 0) {
      return { kind: "string", value: input, span };
    }

    if (literalStart < input.length) {
      parts.push({ kind: "literal", value: input.slice(literalStart) });
    }

    return { kind: "interpolated", parts, span };
  }

  private parseValue(): Value {
    const token = this.advanceOwned();
    const span = token.span;

    switch (token.kind.type) {
      case "stringQuoted": {
        const text = tokenText(token);
        return this.parseStringWithInterpolation(text, span);
      }

      case "stringRaw": {
        const text = tokenText(token);
        return { kind: "string", value: text, span };
      }

      case "stringBare": {
        const text = tokenText(token);
        let value: Value = this.parseStringWithInterpolation(text, span);

        // Check for bracket continuation (e.g., http://[::1]:8080/path)
        if (this.check("lBracket") && value.kind === "string") {
          let fullValue = value.value;
          fullValue += "[";
          this.advance(); // skip [
          while (!this.check("rBracket") && !this.check("eof")) {
            fullValue += tokenText(this.peek());
            this.advance();
          }
          if (this.check("rBracket")) {
            fullValue += "]";
            this.advance();
          }
          // Insert ':' before Number after ']' (port syntax)
          if (fullValue.endsWith("]") && this.check("number")) {
            fullValue += ":";
            fullValue += tokenText(this.peek());
            this.advance();
          }
          // Continue reading trailing bare strings
          while (this.check("stringBare") || this.check("number")) {
            fullValue += tokenText(this.peek());
            this.advance();
          }
          value = { kind: "string", value: fullValue, span };
        }

        return value;
      }

      case "lBracket": {
        // Read [content] as a bare string value (e.g., [::1]:8080 as directive arg)
        let s = "[";
        while (!this.check("rBracket") && !this.check("eof")) {
          s += tokenText(this.peek());
          this.advance();
        }
        if (this.check("rBracket")) {
          s += "]";
          this.advance();
        }
        // Insert ':' before Number after ']' (port syntax)
        if (s.endsWith("]") && this.check("number")) {
          s += ":";
          s += tokenText(this.peek());
          this.advance();
        }
        // Continue reading trailing bare strings
        while (this.check("stringBare") || this.check("number")) {
          s += tokenText(this.peek());
          this.advance();
        }
        return { kind: "string", value: s, span };
      }

      case "interpStart": {
        const pathParts: string[] = [];

        while (true) {
          const advanced = this.advanceOwned();
          if (advanced.kind.type === "interpEnd") {
            break;
            // biome-ignore lint/style/noUselessElse: likely Biome's false-positive?
          } else if (advanced.kind.type === "identifier") {
            pathParts.push(advanced.kind.value);
          } else if (advanced.kind.type === "stringBare") {
            // Dotted path continuation within interpolation
            for (const part of advanced.kind.value.split(".")) {
              if (part.length > 0) {
                pathParts.push(part);
              }
            }
          } else {
            throw new ParseError("Invalid interpolation", advanced.span);
          }
        }

        return {
          kind: "interpolated",
          parts: [{ kind: "expression", path: pathParts }],
          span,
        };
      }

      case "number": {
        if (this.check("lBracket") && !this.peek().hadWhitespace) {
          throw new ParseError(
            "Invalid bare string: a number cannot be directly followed by '[' without whitespace",
            span,
          );
        }

        const integerText = tokenText(token);

        // Check if this number is the start of an IP address (e.g., 192.168.1.1)
        const peekKind = this.peek().kind;
        if (
          peekKind.type === "stringBare" &&
          peekKind.value.startsWith(".") &&
          ![...peekKind.value.slice(1)].every((c) => c >= "0" && c <= "9")
        ) {
          let full = integerText;
          while (this.check("stringBare")) {
            full += tokenText(this.peek());
            this.advance();
          }
          return { kind: "string", value: full, span };
        }

        const result = this.parseNumberLiteral(integerText, span);
        if (result.kind === "integer") {
          return { kind: "integer", value: result.value, span };
        }
        return { kind: "float", value: result.value, span };
      }

      case "boolean":
        return { kind: "boolean", value: tokenText(token) === "true", span };

      default:
        throw new ParseError("Invalid value", span);
    }
  }

  private parseDirective(): Directive {
    const nameToken = this.advanceOwned();
    const span = nameToken.span;
    const name = tokenText(nameToken);
    const args: Value[] = [];

    while (this.isValueStart()) {
      // Reject adjacent value tokens without whitespace between them.
      if (args.length > 0 && !this.peek().hadWhitespace) {
        throw new ParseError("Values must be separated by whitespace", this.peek().span);
      }
      args.push(this.parseValue());
    }

    const block = this.check("lBrace") ? this.parseBlock() : null;

    return { name, args, block, span, trailingComment: null };
  }

  private parseHostPattern(): HostPattern {
    const startSpan = this.peek().span;
    const labels: string[] = [];
    let port: number | null = null;
    let protocol: string | null = null;
    let isIpv6 = false;

    while (true) {
      const token = this.advanceOwned();

      switch (token.kind.type) {
        case "lBracket": {
          isIpv6 = true;
          break;
        }

        case "rBracket": {
          if (isIpv6) {
            const joined = labels.join("");
            labels.length = 0;
            labels.push(joined);
            isIpv6 = false;
            if (this.check("number")) {
              const portToken = this.advanceOwned();
              const portText = tokenText(portToken);
              const portNum = Number.parseInt(portText, 10);
              if (Number.isNaN(portNum) || portNum < 0 || portNum > 65535) {
                throw new ParseError("Invalid port number", portToken.span);
              }
              port = portNum;
            }
          }
          break;
        }

        case "identifier":
        case "number":
        case "stringRaw": {
          labels.push(tokenText(token));
          break;
        }

        case "stringBare": {
          const lexeme = tokenText(token);

          if (isIpv6) {
            labels.push(lexeme);
          } else if (lexeme.startsWith("[") && lexeme.includes("]")) {
            // Handle IPv6 in brackets: [addr] or [addr]:port
            const closePos = lexeme.indexOf("]");
            const addrStr = lexeme.slice(1, closePos);
            const rest = lexeme.slice(closePos + 1);

            if (rest.length === 0) {
              if (!isValidIpv6(addrStr)) {
                throw new ParseError("Invalid IPv6 address", token.span);
              }
              return {
                labels: { kind: "ipAddr", address: `[${addrStr}]` },
                port: null,
                protocol,
                span: startSpan,
              };
            }
            if (rest.startsWith(":") && rest.length > 1) {
              const portStr = rest.slice(1);
              const portNum = Number.parseInt(portStr, 10);
              if (Number.isNaN(portNum) || portNum < 0 || portNum > 65535) {
                throw new ParseError("Invalid port number", token.span);
              }
              if (!isValidIpv6(addrStr)) {
                throw new ParseError("Invalid IPv6 address", token.span);
              }
              return {
                labels: { kind: "ipAddr", address: `[${addrStr}]` },
                port: portNum,
                protocol,
                span: startSpan,
              };
            }
            for (const part of lexeme.split(".")) {
              if (part.length > 0) {
                labels.push(part);
              }
            }
          } else {
            // Split bare string by dots and commas (not colons)
            for (const part of lexeme.split(/[.,]/)) {
              if (part.length === 0) {
                continue;
              }
              if (part.includes(":")) {
                const colonIdx = part.indexOf(":");
                const hostPart = part.slice(0, colonIdx);
                const portStr = part.slice(colonIdx + 1);
                if (hostPart.length > 0) {
                  labels.push(hostPart);
                }
                const portNum = Number.parseInt(portStr, 10);
                if (Number.isNaN(portNum) || portNum < 0 || portNum > 65535) {
                  throw new ParseError("Invalid port number", token.span);
                }
                port = portNum;
              } else {
                labels.push(part);
              }
            }

            // Protocol detection
            const nextPeekKind = this.peek().kind;
            if (
              labels.length > 0 &&
              labels.length <= 1 &&
              protocol === null &&
              nextPeekKind.type === "stringBare" &&
              !nextPeekKind.value.startsWith(".") &&
              !nextPeekKind.value.startsWith(":")
            ) {
              protocol = labels.pop() ?? null;
            }
          }
          break;
        }

        default:
          throw new ParseError("Invalid host label", token.span);
      }

      if (isIpv6) {
        continue;
      }

      if (this.check("stringBare") || this.check("number")) {
        if (!isIpv6 && protocol === null && labels.length === 1) {
          const peekK = this.peek().kind;
          const isHostContinuation =
            peekK.type === "stringBare" &&
            (peekK.value.startsWith(".") || peekK.value.startsWith(":"));
          if (!isHostContinuation) {
            protocol = labels.pop() ?? null;
          }
        } else {
          break;
        }
      } else if (!isIpv6 && this.check("lBracket")) {
        if (protocol === null && labels.length === 1) {
          protocol = labels.pop() ?? null;
        } else {
          throw new ParseError("Invalid host label", this.peek().span);
        }
      } else if (isIpv6 && this.check("rBracket")) {
        // IPv6 addresses are enclosed in brackets
      } else {
        break;
      }
    }

    let hostLabels: HostLabels;

    if (labels.length === 1 && labels[0].includes(":")) {
      const label = labels[0];
      if (!isValidIpv6(label)) {
        throw new ParseError("Invalid IPv6 address", this.peek().span);
      }
      hostLabels = { kind: "ipAddr", address: `[${label}]` };
    } else if (labels.length === 4) {
      const octets = [0, 0, 0, 0];
      let isIpv4 = true;
      let looksLikeIpv4 = true;
      for (let i = 0; i < labels.length; i++) {
        if (isIpv4) {
          const octet = Number.parseInt(labels[i], 10);
          if (!Number.isNaN(octet) && octet >= 0 && octet <= 255 && String(octet) === labels[i]) {
            octets[i] = octet;
          } else {
            isIpv4 = false;
          }
        }

        if (!isIpv4) {
          if ([...labels[i]].some((c) => !(c >= "0" && c <= "9"))) {
            looksLikeIpv4 = false;
          }
          if (!looksLikeIpv4) {
            break;
          }
        }
      }

      if (isIpv4) {
        hostLabels = {
          kind: "ipAddr",
          address: `${octets[0]}.${octets[1]}.${octets[2]}.${octets[3]}`,
        };
      } else if (looksLikeIpv4) {
        throw new ParseError("Invalid IPv4 address", this.peek().span);
      } else {
        hostLabels = { kind: "hostname", labels };
      }
    } else if (labels.length === 1 && labels[0] === "*") {
      hostLabels = { kind: "wildcard" };
    } else {
      hostLabels = { kind: "hostname", labels };
    }

    return { labels: hostLabels, port, protocol, span: startSpan };
  }

  private parseHostBlock(): HostBlock {
    const startSpan = this.peek().span;
    const hosts: HostPattern[] = [];
    while (true) {
      // Skip optional `;` delimiters between host patterns.
      while (this.check("semicolon")) {
        this.advance();
      }

      const host = this.parseHostPattern();
      hosts.push(host);

      if (
        this.peek().kind.type === "identifier" ||
        this.peek().kind.type === "number" ||
        this.peek().kind.type === "stringBare" ||
        this.peek().kind.type === "lBracket"
      ) {
        continue;
      }
      break;
    }
    const block = this.parseBlock();

    return { hosts, block, span: startSpan, trailingComment: null };
  }

  /** Performs a lookahead scan to determine if tokens form a host block. */
  private scansAsHostBlock(): boolean {
    let i = this.pos;
    let inIpv6 = false;

    while (i < this.tokens.length) {
      const token = this.tokens[i];
      const tokenType: string = token.kind.type;

      if (tokenType === "lBrace") return true;
      if (tokenType === "semicolon") {
        i++;
        continue;
      }
      if (tokenType === "lBracket") {
        inIpv6 = true;
        i++;
        continue;
      }
      if (tokenType === "rBracket") {
        inIpv6 = false;
        i++;
        continue;
      }

      if (inIpv6) {
        i++;
        continue;
      }

      if (i > this.pos) {
        const prev = this.tokens[i - 1];
        const prevType: string = prev.kind.type;
        if (
          prevType === "identifier" ||
          prevType === "number" ||
          prevType === "stringBare" ||
          prevType === "stringRaw" ||
          prevType === "boolean" ||
          prevType === "rBracket"
        ) {
          if (
            tokenType !== "lBracket" &&
            tokenType !== "lBrace" &&
            tokenType !== "stringBare" &&
            tokenType !== "stringRaw" &&
            tokenType !== "number" &&
            tokenType !== "identifier" &&
            tokenType !== "boolean"
          ) {
            return false;
          }
        }
      }
      i++;
    }
    return false;
  }

  private looksLikeHost(): boolean {
    return this.scansAsHostBlock();
  }

  private parseStatement(topLevel: boolean): Statement[] {
    // Skip leading semicolon delimiters (`;`) and collect any comments
    const leadingComments: Statement[] = [];
    while (true) {
      const kind = this.peek().kind.type;
      if (kind === "comment") {
        const token = this.advanceOwned();
        leadingComments.push({
          kind: "comment",
          text: tokenText(token),
          span: token.span,
        });
      } else if (kind === "semicolon") {
        this.advance();
      } else {
        break;
      }
    }

    // After collecting comments, check what's next
    if (this.check("eof")) {
      if (topLevel) {
        return leadingComments;
      }
      throw new ParseError("Unexpected end of file, expected '}'", this.peek().span);
    }

    if (this.check("rBrace")) {
      return leadingComments;
    }

    let stmt: Statement;
    const peekKindObj = this.peek().kind;
    const peekKind = peekKindObj.type;

    if (peekKind === "match") {
      stmt = { kind: "matchBlock", data: this.parseMatchBlock() };
    } else if (peekKind === "snippet") {
      stmt = { kind: "snippetBlock", data: this.parseSnippetBlock() };
    } else if (
      (peekKind === "number" ||
        peekKind === "stringBare" ||
        peekKind === "identifier" ||
        peekKind === "boolean" ||
        peekKind === "lBracket") &&
      topLevel &&
      this.looksLikeHost()
    ) {
      stmt = { kind: "hostBlock", data: this.parseHostBlock() };
    } else if (peekKind === "identifier") {
      stmt = { kind: "directive", data: this.parseDirective() };
    } else if (peekKind === "lBrace") {
      stmt = { kind: "globalBlock", data: this.parseBlock() };
    } else {
      throw new ParseError(
        `Unexpected token ${this.peek().kind.type}, expected 'match', 'identifier', '[', '@', 'number' or '*'`,
        this.peek().span,
      );
    }

    // Check for trailing comment
    const trailing = this.consumeTrailingComment();
    if (trailing !== null) {
      setTrailingComment(stmt, trailing);
    }

    return [...leadingComments, stmt];
  }

  parseConfig(): Config {
    const statements: Statement[] = [];
    const trailingComments = new Map<number, string>();
    const blankLinesBefore = new Map<number, number>();

    // Skip leading comments (they become Statement::Comment nodes)
    const leading = this.collectCommentStatements();
    for (const stmt of leading) {
      statements.push(stmt);
    }

    while (!this.check("eof")) {
      const blank = this.blankLinesBeforeCurrent();
      const stmts = this.parseStatement(true);
      for (let i = 0; i < stmts.length; i++) {
        const idx = statements.length;
        if (blank > 0 && i === 0) {
          blankLinesBefore.set(idx, blank);
        }
        const tc = getTrailingCommentFromStatement(stmts[i]);
        if (tc !== null) {
          trailingComments.set(idx, tc);
        }
        statements.push(stmts[i]);
      }
    }

    return { statements, trailingComments, blankLinesBefore };
  }
}

// ============================================================================
// Helper functions
// ============================================================================

function isValidIpv6(s: string): boolean {
  if (!s.includes(":")) return false;
  const parts = s.split(":");
  if (parts.length > 8) return false;
  for (const part of parts) {
    if (part.length > 4) return false;
    if (part.length > 0 && !/^[0-9a-fA-F]*$/.test(part)) return false;
  }
  return true;
}

function getTrailingCommentFromStatement(stmt: Statement): string | null {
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

function setTrailingComment(stmt: Statement, comment: string): void {
  switch (stmt.kind) {
    case "directive":
      (stmt.data as { trailingComment: string | null }).trailingComment = comment;
      break;
    case "hostBlock":
      (stmt.data as { trailingComment: string | null }).trailingComment = comment;
      break;
    case "matchBlock":
      (stmt.data as { trailingComment: string | null }).trailingComment = comment;
      break;
    case "globalBlock":
      break;
    case "snippetBlock":
      (stmt.data as { trailingComment: string | null }).trailingComment = comment;
      break;
    case "comment":
      break;
  }
}

// ============================================================================
// Public API
// ============================================================================

/** Parse a ferron.conf configuration string into an AST. */
export function parse(input: string): Config {
  const lexer = new Lexer(input);
  const tokens: Token[] = [];

  while (true) {
    try {
      const token = lexer.nextTokenOrEof();
      if (token === null) break;
      tokens.push(token);
    } catch (e) {
      if (e instanceof LexerError) {
        throw new ParseError(e.message, e.span);
      }
      throw e;
    }
  }

  const blankLineCounts = lexer.getBlankLineCounts();
  const parser = new Parser(tokens, blankLineCounts);
  return parser.parseConfig();
}
