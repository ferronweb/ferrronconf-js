import type { Span } from "./span.js";

// ============================================================================
// Token types
// ============================================================================

export type TokenKind =
  | { type: "identifier"; value: string }
  | { type: "number"; value: string }
  | { type: "stringQuoted"; value: string }
  | { type: "stringRaw"; value: string }
  | { type: "stringBare"; value: string }
  | { type: "boolean"; value: string }
  | { type: "lBrace" }
  | { type: "rBrace" }
  | { type: "lBracket" }
  | { type: "rBracket" }
  | { type: "semicolon" }
  | { type: "opEq" }
  | { type: "opNeq" }
  | { type: "opRegex" }
  | { type: "opNotRegex" }
  | { type: "opIn" }
  | { type: "match" }
  | { type: "snippet" }
  | { type: "interpStart" }
  | { type: "interpEnd" }
  | { type: "comment"; value: string }
  | { type: "trailingComment"; value: string }
  | { type: "eof" };

export type Token = {
  readonly kind: TokenKind;
  readonly span: Span;
  readonly hadWhitespace: boolean;
};

// ============================================================================
// Lexer error
// ============================================================================

export class LexerError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(`Lexer error at line ${span.line}, column ${span.column}: ${message}`);
    this.name = "LexerError";
    this.span = span;
  }
}

// ============================================================================
// Character classification
// ============================================================================

function isBareStringChar(c: string): boolean {
  return !/\s/.test(c) && !["{", "}", '"', "#", "[", "]", ",", ";"].includes(c);
}

function isWhitespace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

function isAsciiDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function isAsciiAlpha(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
}

function isAlphanumeric(c: string): boolean {
  return isAsciiDigit(c) || isAsciiAlpha(c);
}

// ============================================================================
// Lexer
// ============================================================================

function makeToken(kind: TokenKind, span: Span, hadWhitespace: boolean): Token {
  return { kind, span, hadWhitespace };
}

export class Lexer {
  private chars: string[];
  private pos: number;
  private cur: string;
  private nxt: string;
  private line: number;
  private column: number;
  private prevTokenKind: TokenKind["type"] | undefined;
  private lastNonCommentLine: number;
  private blankLineCounts: number[] = [];
  private atEnd: boolean;

  constructor(input: string) {
    this.chars = [...input];
    this.pos = 0;
    this.atEnd = this.chars.length === 0;
    this.cur = this.atEnd ? "" : this.chars[0];
    this.nxt = this.chars.length > 1 ? this.chars[1] : "";
    this.line = 1;
    this.column = 1;
    this.prevTokenKind = undefined;
    this.lastNonCommentLine = 0;
  }

  private advance(): void {
    if (!this.atEnd) {
      if (this.cur === "\n") {
        this.line++;
        this.column = 1;
      } else {
        this.column++;
      }
    }
    this.pos++;
    if (this.pos >= this.chars.length) {
      this.atEnd = true;
      this.cur = "";
      this.nxt = "";
    } else {
      this.cur = this.chars[this.pos];
      this.nxt = this.pos + 1 < this.chars.length ? this.chars[this.pos + 1] : "";
    }
  }

  private peekChar(): string {
    return this.nxt;
  }

  private curChar(): string {
    // Cast to string to avoid TypeScript narrowing issues after this.cur === "\\" checks
    return this.cur as string;
  }

  private restoreState(savedPos: number, savedLine: number, savedColumn: number): void {
    this.line = savedLine;
    this.column = savedColumn;
    this.pos = savedPos;
    if (savedPos >= this.chars.length) {
      this.atEnd = true;
      this.cur = "";
      this.nxt = "";
    } else {
      this.atEnd = false;
      this.cur = this.chars[savedPos];
      this.nxt = savedPos + 1 < this.chars.length ? this.chars[savedPos + 1] : "";
    }
  }

  private skipWhitespaceWithBlankLines(): {
    hadNewlines: boolean;
    hadWhitespace: boolean;
    blankLines: number;
  } {
    let hadNewlines = false;
    let hadWhitespace = false;
    let consecutiveNewlines = 0;

    const skipBase = (): void => {
      while (!this.atEnd) {
        const c = this.cur;
        if (!isWhitespace(c)) break;
        hadWhitespace = true;
        if (c === "\n" || c === "\r") {
          hadNewlines = true;
          consecutiveNewlines++;
        }
        this.advance();
      }
    };

    skipBase();

    // Line continuation: `\` followed by optional whitespace/comment + newline
    while (true) {
      if (this.atEnd || this.curChar() !== "\\") break;

      const savedLine = this.line;
      const savedColumn = this.column;
      const savedPos = this.pos;

      this.advance(); // skip `\`

      // Skip whitespace after `\` (but not newlines)
      while (!this.atEnd) {
        const c = this.curChar();
        if (!isWhitespace(c) || c === "\n" || c === "\r") break;
        this.advance();
      }

      // If there's a comment, skip it
      if (!this.atEnd && this.curChar() === "#") {
        while (!this.atEnd) {
          const c = this.curChar();
          if (c === "\n" || c === "\r") break;
          this.advance();
        }
      }

      // If we reached a newline, this is a valid continuation
      if (!this.atEnd) {
        const c = this.curChar();
        if (c === "\n" || c === "\r") {
          hadWhitespace = true;
          this.advance();
          skipBase();
          // Check for another continuation — loop back to top
          continue;
        }
      }

      // Not a continuation — restore state
      this.restoreState(savedPos, savedLine, savedColumn);
      break;
    }

    const blankLines = Math.max(0, consecutiveNewlines - 1);
    return { hadNewlines, hadWhitespace, blankLines };
  }

  private readIdentifier(): string {
    let s = "";
    while (!this.atEnd) {
      const c = this.cur;
      if (!isAlphanumeric(c) && c !== "_" && c !== "-") break;
      s += c;
      this.advance();
    }
    return s;
  }

  private readNumber(): string {
    let s = "";
    while (!this.atEnd && isAsciiDigit(this.cur)) {
      s += this.cur;
      this.advance();
    }
    return s;
  }

  private readString(): string {
    let s = "";
    this.advance(); // skip opening "

    while (!this.atEnd) {
      const c = this.cur;
      if (c === '"') break;

      if (c === "\\") {
        const escapeStartLine = this.line;
        const escapeStartColumn = this.column;
        this.advance();
        if (this.atEnd) {
          throw new LexerError("Invalid escape sequence at end of file", {
            line: escapeStartLine,
            column: escapeStartColumn,
          });
        }
        const ec = this.cur;
        switch (ec) {
          case "n":
            s += "\n";
            break;
          case "r":
            s += "\r";
            break;
          case "t":
            s += "\t";
            break;
          case "\\":
            s += "\\";
            break;
          case '"':
            s += '"';
            break;
          default:
            throw new LexerError(`Invalid escape sequence \\${ec}`, {
              line: escapeStartLine,
              column: escapeStartColumn,
            });
        }
      } else {
        s += c;
      }

      this.advance();
    }

    this.advance(); // closing "
    return s;
  }

  private readRawString(): string {
    let s = "";
    this.advance(); // skip opening "

    while (!this.atEnd) {
      if (this.cur === '"') break;
      s += this.cur;
      this.advance();
    }

    this.advance(); // closing "
    return s;
  }

  private readComment(): string {
    let s = "";
    while (!this.atEnd && this.cur !== "\n") {
      s += this.cur;
      this.advance();
    }
    return s;
  }

  private readBareString(): string {
    let s = "";
    while (!this.atEnd && isBareStringChar(this.cur)) {
      s += this.cur;
      this.advance();
    }
    return s;
  }

  /** Returns true if a bare string is allowed at this position. */
  private allowBareString(): boolean {
    return (
      this.prevTokenKind === "identifier" ||
      this.prevTokenKind === "number" ||
      this.prevTokenKind === "stringQuoted" ||
      this.prevTokenKind === "stringRaw" ||
      this.prevTokenKind === "stringBare" ||
      this.prevTokenKind === "boolean" ||
      this.prevTokenKind === "opRegex" ||
      this.prevTokenKind === "opNotRegex" ||
      this.prevTokenKind === "opEq" ||
      this.prevTokenKind === "opNeq" ||
      this.prevTokenKind === "opIn" ||
      this.prevTokenKind === "lBracket"
    );
  }

  private returnToken(token: Token): Token {
    this.prevTokenKind = token.kind.type;
    this.lastNonCommentLine = token.span.line;
    return token;
  }

  /** Returns the next token in the input. */
  nextToken(): Token {
    while (true) {
      const { hadNewlines, hadWhitespace, blankLines } = this.skipWhitespaceWithBlankLines();
      this.blankLineCounts.push(blankLines);

      const span: Span = { line: this.line, column: this.column };

      // EOF
      if (this.atEnd) {
        return this.returnToken(makeToken({ type: "eof" }, span, hadWhitespace));
      }

      const c = this.curChar();
      const nxt = this.peekChar();

      // {{ (interpolation start)
      if (c === "{" && nxt === "{") {
        this.advance();
        this.advance();
        return this.returnToken(makeToken({ type: "interpStart" }, span, hadWhitespace));
      }

      // }} (interpolation end)
      if (c === "}" && nxt === "}") {
        this.advance();
        this.advance();
        return this.returnToken(makeToken({ type: "interpEnd" }, span, hadWhitespace));
      }

      // {
      if (c === "{") {
        this.advance();
        return this.returnToken(makeToken({ type: "lBrace" }, span, hadWhitespace));
      }

      // }
      if (c === "}") {
        this.advance();
        return this.returnToken(makeToken({ type: "rBrace" }, span, hadWhitespace));
      }

      // [
      if (c === "[") {
        this.advance();
        return this.returnToken(makeToken({ type: "lBracket" }, span, hadWhitespace));
      }

      // ]
      if (c === "]") {
        this.advance();
        return this.returnToken(makeToken({ type: "rBracket" }, span, hadWhitespace));
      }

      // ;
      if (c === ";") {
        this.advance();
        return this.returnToken(makeToken({ type: "semicolon" }, span, hadWhitespace));
      }

      // r" (raw string)
      if (c === "r" && nxt === '"') {
        this.advance(); // skip 'r', now at '"'
        const value = this.readRawString();
        return this.returnToken(makeToken({ type: "stringRaw", value }, span, hadWhitespace));
      }

      // " (quoted string)
      if (c === '"') {
        const value = this.readString();
        return this.returnToken(makeToken({ type: "stringQuoted", value }, span, hadWhitespace));
      }

      // # (comment)
      if (c === "#") {
        const commentText = this.readComment();
        const isTrailing =
          !hadNewlines && this.lastNonCommentLine === span.line && this.prevTokenKind !== undefined;
        const kind: TokenKind = isTrailing
          ? { type: "trailingComment", value: commentText }
          : { type: "comment", value: commentText };
        // Don't update prevTokenKind for comments
        return makeToken(kind, span, hadWhitespace);
      }

      // ==
      if (c === "=" && nxt === "=") {
        this.advance();
        this.advance();
        return this.returnToken(makeToken({ type: "opEq" }, span, hadWhitespace));
      }

      // !=
      if (c === "!" && nxt === "=") {
        this.advance();
        this.advance();
        return this.returnToken(makeToken({ type: "opNeq" }, span, hadWhitespace));
      }

      // ~
      if (c === "~") {
        this.advance();
        return this.returnToken(makeToken({ type: "opRegex" }, span, hadWhitespace));
      }

      // !~
      if (c === "!" && nxt === "~") {
        this.advance();
        this.advance();
        return this.returnToken(makeToken({ type: "opNotRegex" }, span, hadWhitespace));
      }

      // number (including -number, +number)
      if (isAsciiDigit(c)) {
        const n = this.readNumber();
        return this.returnToken(makeToken({ type: "number", value: n }, span, hadWhitespace));
      }

      if (c === "-" && isAsciiDigit(nxt)) {
        this.advance();
        const n = this.readNumber();
        return this.returnToken(makeToken({ type: "number", value: `-${n}` }, span, hadWhitespace));
      }

      if (c === "+" && isAsciiDigit(nxt)) {
        this.advance();
        const n = this.readNumber();
        return this.returnToken(makeToken({ type: "number", value: n }, span, hadWhitespace));
      }

      // * (wildcard)
      if (c === "*" && (!this.allowBareString() || hadNewlines)) {
        this.advance();
        return this.returnToken(makeToken({ type: "stringBare", value: "*" }, span, hadWhitespace));
      }

      // bare string (context-sensitive)
      if (isBareStringChar(c) && this.allowBareString() && !hadNewlines) {
        const value = this.readBareString();
        const kind: TokenKind =
          value === "true" || value === "false"
            ? { type: "boolean", value }
            : { type: "stringBare", value };
        return this.returnToken(makeToken(kind, span, hadWhitespace));
      }

      // identifier (alphabetic start) / keywords
      if (isAsciiAlpha(c)) {
        const id = this.readIdentifier();
        const kind: TokenKind =
          id === "match"
            ? { type: "match" }
            : id === "snippet"
              ? { type: "snippet" }
              : id === "in"
                ? { type: "opIn" }
                : { type: "identifier", value: id };
        return this.returnToken(makeToken(kind, span, hadWhitespace));
      }

      // Unknown character — skip
      this.advance();
    }
  }

  /** Returns the next token or null at EOF. */
  nextTokenOrEof(): Token | null {
    if (this.prevTokenKind === "eof") {
      return null;
    }
    return this.nextToken();
  }

  /** Returns the blank line counts collected during lexing. */
  getBlankLineCounts(): number[] {
    return this.blankLineCounts;
  }
}
