import { describe, expect, it } from "vitest";
import { ParseError, display, parse } from "../src/index.js";
import {
  findDirectives,
  findHostBlocks,
  findMatchBlocks,
  getBooleanArg,
  getIntegerArg,
  getStringArg,
  hostLabelsToString,
  hostPatternToFullString,
  hostPatternToString,
  isComment,
  isComparison,
  isEquality,
  isInequality,
  isRegexExpr,
  isRegexOp,
  matchesHost,
  operandAsFloat,
  operandAsIdentifier,
  operandAsInteger,
  operandAsString,
  operatorToString,
  stringPartToString,
  valueAsBoolean,
  valueAsFloat,
  valueAsInteger,
  valueAsInterpolatedString,
  valueAsString,
} from "../src/index.js";
import type {
  HostBlock,
  HostLabels,
  MatchBlock,
  Statement,
  StringPart,
  Value,
} from "../src/index.js";

describe("ferronconf parser", () => {
  // ===========================================================================
  // Integration Test
  // ===========================================================================
  it("should parse a complete ferron.conf example", () => {
    const input = `
# Global runtime settings
{
  runtime {
    io_uring true
  }
}

# Snippet
snippet set_curl {
  header X-Curl 1
}

# Matcher definition
match curl_client {
  request.header.user_agent ~ "curl"
}

# Edge case test ("true" would be classified as a boolean by the lexer here)
true.example {
  root {{env.TRUE_WWWROOT}}
}

# Default HTTP settings
http * {
  header X-Powered-By MyServer
}

# Main site
example.com {
  root /var/www/example

  if curl_client {
    use set_curl
  }
}

# Wildcard subdomains
*.example.com {
  reverse_proxy localhost:9000
}

# Wildcard host
*:8443 {
  root /var/www/wildcard
}

# TCP service
tcp *:5432 {
  proxy localhost:5432
}
`;

    const config = parse(input);

    // 1. Check Global Block
    const globalBlock = config.statements.find((s) => s.kind === "globalBlock");
    expect(globalBlock).toBeDefined();
    if (globalBlock?.kind === "globalBlock") {
      const block = globalBlock.data;
      const runtime = block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "runtime",
      );
      expect(runtime).toBeDefined();
      if (runtime?.kind === "directive") {
        expect(runtime.data.block).not.toBeNull();
        if (runtime.data.block) {
          const ioUring = runtime.data.block.statements.find(
            (s) => s.kind === "directive" && s.data.name === "io_uring",
          );
          expect(ioUring).toBeDefined();
          if (ioUring?.kind === "directive") {
            expect(getBooleanArg(ioUring.data, 0)).toBe(true);
          }
        }
      }
    }

    // 2. Check Snippet
    const snippetBlock = config.statements.find((s) => s.kind === "snippetBlock");
    expect(snippetBlock).toBeDefined();
    if (snippetBlock?.kind === "snippetBlock") {
      expect(snippetBlock.data.name).toBe("set_curl");
      const header = snippetBlock.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "header",
      );
      expect(header).toBeDefined();
      if (header?.kind === "directive") {
        expect(getStringArg(header.data, 0)).toBe("X-Curl");
        expect(getIntegerArg(header.data, 1)).toBe(1);
      }
    }

    // 3. Check Matcher
    const matchBlocks = findMatchBlocks(config);
    const curlClient = matchBlocks.find((m) => m.matcher === "curl_client");
    expect(curlClient).toBeDefined();
    if (curlClient) {
      expect(curlClient.expressions.length).toBeGreaterThan(0);
      const expr = curlClient.expressions[0];
      expect(isRegexExpr(expr)).toBe(true);
      expect(operandAsIdentifier(expr.left)?.join(".")).toBe("request.header.user_agent");
      expect(operandAsString(expr.right)).toBe("curl");
    }

    // 4. Check 'true.example' Host Block
    const trueExample = config.statements.find((s) => {
      if (s.kind === "hostBlock" && matchesHost(s.data, "true.example")) return true;
      return false;
    });
    expect(trueExample).toBeDefined();
    if (trueExample?.kind === "hostBlock") {
      const root = trueExample.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "root",
      );
      expect(root).toBeDefined();
      if (root?.kind === "directive") {
        const val = root.data.args[0];
        if (val.kind === "interpolated") {
          expect(val.parts).toEqual([{ kind: "expression", path: ["env", "TRUE_WWWROOT"] }]);
        } else {
          expect.fail("Expected interpolation for root argument");
        }
      }
    }

    // 5. Check 'http *' Host Block
    const httpStar = config.statements.find((s) => {
      if (s.kind === "hostBlock") {
        return s.data.hosts.some((h) => h.protocol === "http" && h.labels.kind === "wildcard");
      }
      return false;
    });
    expect(httpStar).toBeDefined();
    if (httpStar?.kind === "hostBlock") {
      const poweredBy = httpStar.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "header",
      );
      expect(poweredBy).toBeDefined();
      if (poweredBy?.kind === "directive") {
        expect(getStringArg(poweredBy.data, 0)).toBe("X-Powered-By");
        expect(getStringArg(poweredBy.data, 1)).toBe("MyServer");
      }
    }

    // 6. Check 'example.com' Host Block
    const exampleCom = config.statements.find((s) => {
      if (s.kind === "hostBlock" && matchesHost(s.data, "example.com")) return true;
      return false;
    });
    expect(exampleCom).toBeDefined();
    if (exampleCom?.kind === "hostBlock") {
      const root = exampleCom.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "root",
      );
      expect(root).toBeDefined();
      if (root?.kind === "directive") {
        expect(getStringArg(root.data, 0)).toBe("/var/www/example");
      }

      const ifDirective = exampleCom.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "if",
      );
      expect(ifDirective).toBeDefined();
      if (ifDirective?.kind === "directive") {
        expect(valueAsString(ifDirective.data.args[0])).toBe("curl_client");
      }
    }

    // 7. Check TCP service
    const tcpService = config.statements.find((s) => {
      if (s.kind === "hostBlock") {
        return s.data.hosts.some((h) => h.protocol === "tcp" && h.port === 5432);
      }
      return false;
    });
    expect(tcpService).toBeDefined();
    if (tcpService?.kind === "hostBlock") {
      const proxy = tcpService.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "proxy",
      );
      expect(proxy).toBeDefined();
      if (proxy?.kind === "directive") {
        expect(getStringArg(proxy.data, 0)).toBe("localhost:5432");
      }
    }

    // 8. Check "*:8443" block
    const hasWildcard = config.statements.some((s) => {
      if (s.kind === "hostBlock") {
        return s.data.hosts.some((h) => h.labels.kind === "wildcard" && h.port === 8443);
      }
      return false;
    });
    expect(hasWildcard).toBe(true);
  });

  // ===========================================================================
  // Complex Values
  // ===========================================================================
  it("should parse complex value types", () => {
    const input = `
directive_float 3.14
directive_neg -10
directive_neg_float -3.14
directive_string "string with \\"escape\\""
directive_interp {{ nested.var }}
directive_interp_multi "prefix {{ nested.var }} suffix {{ other.value }}"
directive_bools true false
`;
    const config = parse(input);

    const dFloat = findDirectives(config, "directive_float")[0];
    expect(valueAsFloat(dFloat.args[0])).toBeCloseTo(3.14);

    const dNeg = findDirectives(config, "directive_neg")[0];
    expect(valueAsInteger(dNeg.args[0])).toBe(-10);

    const dNegFloat = findDirectives(config, "directive_neg_float")[0];
    expect(valueAsFloat(dNegFloat.args[0])).toBeCloseTo(-3.14);

    const dStr = findDirectives(config, "directive_string")[0];
    expect(valueAsString(dStr.args[0])).toBe('string with "escape"');

    const dInterp = findDirectives(config, "directive_interp")[0];
    const interpParts = valueAsInterpolatedString(dInterp.args[0]);
    expect(interpParts).toEqual([{ kind: "expression", path: ["nested", "var"] }]);

    const dInterpMulti = findDirectives(config, "directive_interp_multi")[0];
    const multiParts = valueAsInterpolatedString(dInterpMulti.args[0]);
    expect(multiParts).toEqual([
      { kind: "literal", value: "prefix " },
      { kind: "expression", path: ["nested", "var"] },
      { kind: "literal", value: " suffix " },
      { kind: "expression", path: ["other", "value"] },
    ]);

    const dBool = findDirectives(config, "directive_bools")[0];
    expect(getBooleanArg(dBool, 0)).toBe(true);
    expect(getBooleanArg(dBool, 1)).toBe(false);
  });

  // ===========================================================================
  // Host Patterns
  // ===========================================================================
  it("should parse various host patterns", () => {
    const input = `
[::1] {}
[2001:db8::1]:8080 {}
127.0.0.1 {}
`;
    const config = parse(input);

    const ipv6Localhost = config.statements.find((s) => {
      if (s.kind === "hostBlock") {
        return hostLabelsToString(s.data.hosts[0].labels) === "[::1]";
      }
      return false;
    });
    expect(ipv6Localhost).toBeDefined();

    const ipv6Port = config.statements.find((s) => {
      if (s.kind === "hostBlock") {
        return s.data.hosts[0].port === 8080;
      }
      return false;
    });
    expect(ipv6Port).toBeDefined();
    if (ipv6Port?.kind === "hostBlock") {
      expect(hostLabelsToString(ipv6Port.data.hosts[0].labels)).toBe("[2001:db8::1]");
    }

    const ipv4 = config.statements.find((s) => {
      if (s.kind === "hostBlock") {
        return hostPatternToString(s.data.hosts[0]) === "127.0.0.1";
      }
      return false;
    });
    expect(ipv4).toBeDefined();
    if (ipv4?.kind === "hostBlock") {
      expect(ipv4.data.hosts[0].labels.kind).toBe("ipAddr");
    }
  });

  // ===========================================================================
  // Top-Level Ambiguity
  // ===========================================================================
  it("should parse quoted top-level as directive, not host block", () => {
    const inputQuoted = `
    dir_quoted "arg" {
        inside true
    }
    `;
    const config = parse(inputQuoted);
    const stmt = config.statements[0];
    if (stmt.kind !== "directive") {
      expect.fail("dir_quoted did not parse as Directive");
    }
    expect(stmt.data.name).toBe("dir_quoted");
    expect(valueAsString(stmt.data.args[0])).toBe("arg");
    expect(stmt.data.block).not.toBeNull();
  });

  it("should parse bare top-level identifier with braces as host block", () => {
    const inputBare = `
    dir_bare arg { }
    `;
    const config = parse(inputBare);
    const stmt = config.statements[0];
    if (stmt.kind !== "hostBlock") {
      expect.fail("dir_bare did not parse as HostBlock");
    }
    expect(stmt.data.hosts[0].protocol).toBe("dir_bare");
    expect(hostPatternToString(stmt.data.hosts[0])).toBe("arg");
  });

  it("should handle mixed quoted and bare string directives", () => {
    const input = `
    dir_mixed "arg1" arg2 "arg3"
    `;
    const config = parse(input);
    const stmt = config.statements[0];
    if (stmt.kind !== "directive") {
      expect.fail("dir_mixed did not parse as Directive");
    }
    expect(stmt.data.name).toBe("dir_mixed");
    expect(valueAsString(stmt.data.args[0])).toBe("arg1");
    expect(valueAsString(stmt.data.args[1])).toBe("arg2");
    expect(valueAsString(stmt.data.args[2])).toBe("arg3");
  });

  // ===========================================================================
  // Error Path Tests
  // ===========================================================================
  it("should reject unclosed interpolation in quoted string", () => {
    const input = 'directive "prefix {{ missing"';
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject unclosed interpolation in bare string", () => {
    const input = "directive {{ missing";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should handle empty input", () => {
    const config = parse("");
    expect(config.statements.length).toBe(0);
  });

  it("should handle input with only comments", () => {
    const input = "# just a comment\n# another comment\n";
    const config = parse(input);
    expect(config.statements.length).toBe(2);
    expect(config.statements.every((s) => isComment(s))).toBe(true);
  });

  it("should handle input with only whitespace", () => {
    const input = "   \n\n  \t  \n";
    const config = parse(input);
    expect(config.statements.length).toBe(0);
  });

  it("should reject unclosed blocks", () => {
    const input = "example.com { nested {";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject unclosed host block", () => {
    const input = "* {";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject invalid IPv6 address", () => {
    const input = "[gggg::1] {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject IPv4 octet out of range", () => {
    const input = "256.0.0.1 {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject last IPv4 octet out of range", () => {
    const input = "1.2.3.256 {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject port number larger than 65535", () => {
    const input = "example.com:99999 {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject non-numeric port", () => {
    const input = "example.com:abc {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject match block without matcher name", () => {
    const input = "match {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject snippet block without name", () => {
    const input = "snippet {}";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject invalid operator in match expression", () => {
    const input = `
match foo {
    a $$ b
}
`;
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject missing right operand in match expression", () => {
    const input = `
match foo {
    a ==
}
`;
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should parse empty match block with no expressions", () => {
    const input = "match foo { }";
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    expect(matchBlocks.length).toBe(1);
    expect(matchBlocks[0].expressions.length).toBe(0);
  });

  // ===========================================================================
  // AST Helper Method Edge Cases
  // ===========================================================================
  it("should return undefined for getStringArg on integer", () => {
    const config = parse("directive 42");
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBeUndefined();
  });

  it("should return undefined for getStringArg out of range", () => {
    const config = parse("directive hello");
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 1)).toBeUndefined();
  });

  it("should return undefined for getIntegerArg on string", () => {
    const config = parse("directive hello");
    const d = findDirectives(config, "directive")[0];
    expect(getIntegerArg(d, 0)).toBeUndefined();
  });

  it("should return undefined for getIntegerArg out of range", () => {
    const config = parse("directive 42");
    const d = findDirectives(config, "directive")[0];
    expect(getIntegerArg(d, 1)).toBeUndefined();
  });

  it("should return undefined for getBooleanArg on string", () => {
    const config = parse("directive hello");
    const d = findDirectives(config, "directive")[0];
    expect(getBooleanArg(d, 0)).toBeUndefined();
  });

  it("should return undefined for getBooleanArg out of range", () => {
    const config = parse("directive true");
    const d = findDirectives(config, "directive")[0];
    expect(getBooleanArg(d, 1)).toBeUndefined();
  });

  it("should return undefined for valueAsString on non-string", () => {
    const config = parse("directive 42");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsString(d.args[0])).toBeUndefined();
  });

  it("should return undefined for valueAsInterpolatedString on plain string", () => {
    const config = parse("directive hello");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsInterpolatedString(d.args[0])).toBeUndefined();
  });

  it("should return undefined for valueAsInteger on float", () => {
    const config = parse("directive 3.14");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsInteger(d.args[0])).toBeUndefined();
  });

  it("should return undefined for valueAsFloat on integer", () => {
    const config = parse("directive 42");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsFloat(d.args[0])).toBeUndefined();
  });

  it("should return undefined for valueAsBoolean on string", () => {
    const config = parse("directive hello");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsBoolean(d.args[0])).toBeUndefined();
  });

  it("should return null block for directive without block", () => {
    const config = parse("directive hello");
    const d = config.statements[0];
    if (d.kind === "directive") {
      expect(d.data.block).toBeNull();
    } else {
      expect.fail("Expected Directive");
    }
  });

  it("should return undefined for nonexistent directives in block", () => {
    const config = parse("directive hello");
    const d = config.statements[0];
    if (d.kind === "directive") {
      const found = d.data.block?.statements.filter(
        (s) => s.kind === "directive" && s.data.name === "nonexistent",
      );
      expect(found).toBeUndefined();
    } else {
      expect.fail("Expected Directive");
    }
  });

  it("should convert host pattern to string without port", () => {
    const config = parse("example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(hostPatternToString(hb.hosts[0])).toBe("example.com");
  });

  it("should convert host pattern to string with port", () => {
    const config = parse("example.com:8080 {}");
    const hb = findHostBlocks(config)[0];
    expect(hostPatternToString(hb.hosts[0])).toBe("example.com:8080");
  });

  it("should convert host pattern to full string without protocol", () => {
    const config = parse("example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(hostPatternToFullString(hb.hosts[0])).toBe("example.com");
  });

  it("should convert host pattern to full string with protocol", () => {
    const config = parse("http example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(hostPatternToFullString(hb.hosts[0])).toBe("http example.com");
  });

  it("should convert literal StringPart to string", () => {
    const config = parse('directive "hello world"');
    const d = findDirectives(config, "directive")[0];
    const val = d.args[0];
    if (val.kind === "string") {
      const sp: StringPart = { kind: "literal", value: val.value };
      expect(stringPartToString(sp)).toBe("hello world");
    } else {
      expect.fail("Expected string value");
    }
  });

  it("should convert expression StringPart to string", () => {
    const config = parse('directive "{{app.root}}"');
    const d = findDirectives(config, "directive")[0];
    if (d.args[0].kind === "interpolated") {
      const parts = d.args[0].parts;
      const sp = parts[0];
      expect(stringPartToString(sp)).toBe("{{app.root}}");
    } else {
      expect.fail("Expected interpolated string");
    }
  });

  it("should convert wildcard host labels to string", () => {
    const config = parse("* {}");
    const hb = findHostBlocks(config)[0];
    expect(hostLabelsToString(hb.hosts[0].labels)).toBe("*");
  });

  it("should convert hostname host labels to string", () => {
    const config = parse("example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(hostLabelsToString(hb.hosts[0].labels)).toBe("example.com");
  });

  it("should convert IP address host labels to string", () => {
    const config = parse("127.0.0.1 {}");
    const hb = findHostBlocks(config)[0];
    expect(hostLabelsToString(hb.hosts[0].labels)).toBe("127.0.0.1");
  });

  it("should match wildcard host correctly", () => {
    const config = parse("* {}");
    const hb = findHostBlocks(config)[0];
    expect(matchesHost(hb, "*")).toBe(true);
    expect(matchesHost(hb, "anything")).toBe(false);
    expect(matchesHost(hb, "example.com")).toBe(false);
  });

  it("should match exact host correctly", () => {
    const config = parse("example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(matchesHost(hb, "example.com")).toBe(true);
    expect(matchesHost(hb, "other.com")).toBe(false);
  });

  it("should convert operators to string representation", () => {
    expect(operatorToString({ kind: "eq", span: { line: 0, column: 0 } })).toBe("==");
    expect(operatorToString({ kind: "notEq", span: { line: 0, column: 0 } })).toBe("!=");
    expect(operatorToString({ kind: "regex", span: { line: 0, column: 0 } })).toBe("~");
    expect(operatorToString({ kind: "notRegex", span: { line: 0, column: 0 } })).toBe("!~");
    expect(operatorToString({ kind: "in", span: { line: 0, column: 0 } })).toBe("in");
  });

  it("should identify comparison operators", () => {
    expect(isComparison({ kind: "eq", span: { line: 0, column: 0 } })).toBe(true);
    expect(isComparison({ kind: "notEq", span: { line: 0, column: 0 } })).toBe(true);
    expect(isComparison({ kind: "regex", span: { line: 0, column: 0 } })).toBe(false);
    expect(isComparison({ kind: "notRegex", span: { line: 0, column: 0 } })).toBe(false);
    expect(isComparison({ kind: "in", span: { line: 0, column: 0 } })).toBe(false);
  });

  it("should identify regex operators", () => {
    expect(isRegexOp({ kind: "regex", span: { line: 0, column: 0 } })).toBe(true);
    expect(isRegexOp({ kind: "notRegex", span: { line: 0, column: 0 } })).toBe(true);
    expect(isRegexOp({ kind: "eq", span: { line: 0, column: 0 } })).toBe(false);
    expect(isRegexOp({ kind: "notEq", span: { line: 0, column: 0 } })).toBe(false);
    expect(isRegexOp({ kind: "in", span: { line: 0, column: 0 } })).toBe(false);
  });

  it("should identify equality matcher expressions", () => {
    const input = `
match foo {
    a == b
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(isEquality(expr)).toBe(true);
    expect(isInequality(expr)).toBe(false);
    expect(isRegexExpr(expr)).toBe(false);
  });

  it("should identify inequality matcher expressions", () => {
    const input = `
match foo {
    a != b
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(isEquality(expr)).toBe(false);
    expect(isInequality(expr)).toBe(true);
    expect(isRegexExpr(expr)).toBe(false);
  });

  it("should identify regex matcher expressions", () => {
    const input = `
match foo {
    a ~ b
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(isEquality(expr)).toBe(false);
    expect(isInequality(expr)).toBe(false);
    expect(isRegexExpr(expr)).toBe(true);
  });

  it("should identify notRegex matcher expressions", () => {
    const input = `
match foo {
    a !~ b
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(isRegexExpr(expr)).toBe(true);
  });

  it("should extract string from operand", () => {
    const input = `
match foo {
    "hello" == "world"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsString(expr.left)).toBe("hello");
    expect(operandAsString(expr.right)).toBe("world");
  });

  it("should return undefined when operand is identifier, not string", () => {
    const input = `
match foo {
    a.b == "c"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsString(expr.left)).toBeUndefined();
  });

  it("should extract identifier path from operand", () => {
    const input = `
match foo {
    a.b.c == "d"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsIdentifier(expr.left)?.join(".")).toBe("a.b.c");
    expect(operandAsString(expr.left)).toBeUndefined();
  });

  it("should extract integer from operand", () => {
    const input = `
match foo {
    42 == 42
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsInteger(expr.left)).toBe(42);
    expect(operandAsInteger(expr.right)).toBe(42);
  });

  it("should extract float from operand", () => {
    const input = `
match foo {
    3.14 == 3.14
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsFloat(expr.left)).toBeCloseTo(3.14);
    expect(operandAsFloat(expr.right)).toBeCloseTo(3.14);
  });

  // ===========================================================================
  // Edge Case Parsing Tests
  // ===========================================================================
  it("should parse empty global block", () => {
    const config = parse("{ }");
    expect(config.statements.length).toBe(1);
    const stmt = config.statements[0];
    if (stmt.kind === "globalBlock") {
      expect(stmt.data.statements.length).toBe(0);
    } else {
      expect.fail("Expected GlobalBlock");
    }
  });

  it("should parse deeply nested blocks", () => {
    const input = "outer { inner { deep { } } }";
    const config = parse(input);
    const stmt = config.statements[0];
    if (stmt.kind === "hostBlock") {
      const hb = stmt.data;
      expect(hb.hosts[0].labels).toEqual({ kind: "hostname", labels: ["outer"] });
      const inner = hb.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "inner",
      );
      expect(inner).toBeDefined();
      if (inner?.kind === "directive") {
        expect(inner.data.block).not.toBeNull();
        const deep = inner.data.block?.statements.find(
          (s) => s.kind === "directive" && s.data.name === "deep",
        );
        expect(deep).toBeDefined();
        if (deep?.kind === "directive") {
          expect(deep.data.block).not.toBeNull();
        }
      }
    } else {
      expect.fail("Expected HostBlock");
    }
  });

  it("should round-trip nested blocks through display", () => {
    const input = "outer { inner { deep { } } }";
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    if (reparsed.statements[0]?.kind === "directive") {
      expect(reparsed.statements[0].data.name).toBe("outer");
      expect(reparsed.statements[0].data.block).not.toBeNull();
    }
  });

  it("should parse multiple global blocks", () => {
    const input = "{ a 1 } { b 2 }";
    const config = parse(input);
    const globalBlocks = config.statements.filter((s) => s.kind === "globalBlock");
    expect(globalBlocks.length).toBe(2);
  });

  it("should parse snippet with nested block", () => {
    const input = `
snippet foo {
    nested {
        inside true
    }
}
`;
    const config = parse(input);
    const stmt = config.statements[0];
    if (stmt.kind === "snippetBlock") {
      expect(stmt.data.name).toBe("foo");
      const nested = stmt.data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "nested",
      );
      expect(nested).toBeDefined();
    } else {
      expect.fail("Expected SnippetBlock");
    }
  });

  it("should parse all five match operators", () => {
    const input = `
match all_ops {
    a == b
    a != b
    a ~ b
    a !~ b
    a in b
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    expect(matchBlocks[0].expressions.length).toBe(5);
    expect(isEquality(matchBlocks[0].expressions[0])).toBe(true);
    expect(isInequality(matchBlocks[0].expressions[1])).toBe(true);
    expect(isRegexExpr(matchBlocks[0].expressions[2])).toBe(true);
    expect(isRegexExpr(matchBlocks[0].expressions[3])).toBe(true);
    expect(operatorToString(matchBlocks[0].expressions[4].operator)).toBe("in");
  });

  it("should parse match with string operands", () => {
    const input = `
match foo {
    "literal" == "literal"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsString(expr.left)).toBe("literal");
    expect(operandAsString(expr.right)).toBe("literal");
  });

  it("should parse match with number operands", () => {
    const input = `
match foo {
    100 == 100
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsInteger(expr.left)).toBe(100);
    expect(operandAsInteger(expr.right)).toBe(100);
  });

  it("should parse match with mixed identifier and string operands", () => {
    const input = `
match foo {
    request.path ~ "/api"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsIdentifier(expr.left)?.join(".")).toBe("request.path");
    expect(operandAsString(expr.right)).toBe("/api");
  });

  it("should parse comma-separated host patterns", () => {
    const input = "a.com, b.com:8080 {}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts.length).toBe(2);
    expect(hostPatternToString(hb.hosts[0])).toBe("a.com");
    expect(hostPatternToString(hb.hosts[1])).toBe("b.com:8080");
  });

  it("should parse wildcard host", () => {
    const config = parse("* {}");
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].labels.kind).toBe("wildcard");
  });

  it("should parse protocol with bare string host", () => {
    const config = parse("http example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].protocol).toBe("http");
    expect(hostPatternToString(hb.hosts[0])).toBe("example.com");
  });

  it("should parse protocol with numeric host", () => {
    const config = parse("123 example.com {}");
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].protocol).toBe("123");
    expect(hostPatternToString(hb.hosts[0])).toBe("example.com");
  });

  it("should parse IPv4 address with port", () => {
    const config = parse("127.0.0.1:8080 {}");
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].port).toBe(8080);
    expect(hb.hosts[0].labels.kind).toBe("ipAddr");
  });

  it("should parse empty host block body", () => {
    const config = parse("* { }");
    const hb = findHostBlocks(config)[0];
    expect(hb.block.statements.length).toBe(0);
  });

  it("should parse -0 as integer 0", () => {
    const config = parse("directive -0");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsInteger(d.args[0]) === 0).toBe(true);
  });

  it("should parse leading zeros in number", () => {
    const config = parse("directive 007");
    const d = findDirectives(config, "directive")[0];
    expect(valueAsInteger(d.args[0])).toBe(7);
  });

  it("should parse empty quoted string", () => {
    const config = parse('directive ""');
    const d = findDirectives(config, "directive")[0];
    expect(valueAsString(d.args[0])).toBe("");
  });

  it("should parse all escape sequences", () => {
    const input = 'directive "\\n\\r\\t\\\\"';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(valueAsString(d.args[0])).toBe("\n\r\t\\");
  });

  it("should handle comment without trailing newline", () => {
    const input = "dir # comment";
    const config = parse(input);
    expect(config.statements.length).toBe(1);
  });

  it("should parse multiple consecutive comments", () => {
    const input = "# a\n# b\n# c\n";
    const config = parse(input);
    expect(config.statements.length).toBe(3);
    expect(config.statements.every((s) => isComment(s))).toBe(true);
  });

  it("should parse unicode in quoted string", () => {
    const input = 'directive "hello 世界"';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(valueAsString(d.args[0])).toBe("hello 世界");
  });

  it("should parse bare string after operator in match", () => {
    const input = `
match foo {
    a ~ bare_string
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    const expr = matchBlocks[0].expressions[0];
    expect(operandAsString(expr.right)).toBe("bare_string");
  });

  // ===========================================================================
  // Display / Round-Trip Tests
  // ===========================================================================
  it("should round-trip simple host block through display", () => {
    const input = "example.com { root /var/www }";
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    expect(reparsed.statements.length).toBe(1);
    expect(hostPatternToString(findHostBlocks(reparsed)[0].hosts[0])).toBe("example.com");
  });

  it("should round-trip interpolated string through display", () => {
    const input = 'directive "{{app.root}}/www"';
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    const d = findDirectives(reparsed, "directive")[0];
    if (d.args[0].kind === "interpolated") {
      const parts = d.args[0].parts;
      expect(parts.length).toBe(2);
      if (parts[0].kind === "expression") {
        expect(parts[0].path.join(".")).toBe("app.root");
      } else {
        expect.fail("Expected expression part");
      }
      if (parts[1].kind === "literal") {
        expect(parts[1].value).toBe("/www");
      } else {
        expect.fail("Expected literal part");
      }
    } else {
      expect.fail("Expected interpolated string");
    }
  });

  it("should round-trip IPv6 address through display", () => {
    const input = "[::1]:8080 {}";
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    const hb = findHostBlocks(reparsed)[0];
    expect(hb.hosts[0].port).toBe(8080);
    expect(hb.hosts[0].labels.kind).toBe("ipAddr");
  });

  it("should round-trip multiple host patterns through display", () => {
    const input = "a.com, b.com:8080 {}";
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    const hb = findHostBlocks(reparsed)[0];
    expect(hb.hosts.length).toBe(2);
    expect(hostPatternToString(hb.hosts[0])).toBe("a.com");
    expect(hostPatternToString(hb.hosts[1])).toBe("b.com:8080");
  });

  it("should round-trip nested blocks through display", () => {
    const input = "outer { inner { deep { } } }";
    const config = parse(input);
    const formatted = display(config);
    expect(formatted).toContain("outer");
    expect(formatted).toContain("inner");
    expect(formatted).toContain("deep");
    const reparsed = parse(formatted);
    if (reparsed.statements[0]?.kind === "directive") {
      expect(reparsed.statements[0].data.name).toBe("outer");
      expect(reparsed.statements[0].data.block).not.toBeNull();
    }
  });

  it("should round-trip all value types through display", () => {
    const input = `
str_val "hello"
int_val 42
float_val 3.14
bool_val true
interp_val "{{app.root}}"
`;
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);

    expect(getStringArg(findDirectives(reparsed, "str_val")[0], 0)).toBe("hello");
    expect(getIntegerArg(findDirectives(reparsed, "int_val")[0], 0)).toBe(42);
    expect(getIntegerArg(findDirectives(reparsed, "float_val")[0], 0)).toBeUndefined();
    expect(getBooleanArg(findDirectives(reparsed, "bool_val")[0], 0)).toBe(true);
  });

  it("should display empty config", () => {
    const formatted = display({
      statements: [],
      trailingComments: new Map(),
      blankLinesBefore: new Map(),
    });
    expect(formatted).toBe("");
  });

  it("should round-trip match block through display", () => {
    const input = `
match foo {
    a ~ "b"
}
`;
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    const matchBlocks = findMatchBlocks(reparsed);
    expect(matchBlocks.length).toBe(1);
    expect(matchBlocks[0].matcher).toBe("foo");
    expect(matchBlocks[0].expressions.length).toBe(1);
  });

  it("should round-trip snippet block through display", () => {
    const input = `
snippet foo {
    bar true
}
`;
    const config = parse(input);
    const formatted = display(config);
    expect(formatted).toContain("snippet");
    expect(formatted).toContain("foo");
    expect(formatted).toContain("bar");
    const reparsed = parse(formatted);
    if (reparsed.statements[0]?.kind === "snippetBlock") {
      expect(reparsed.statements[0].data.name).toBe("foo");
      const bar = reparsed.statements[0].data.block.statements.find(
        (s) => s.kind === "directive" && s.data.name === "bar",
      );
      expect(bar).toBeDefined();
    }
  });

  it("should round-trip global block through display", () => {
    const input = "{\n  runtime {\n    io_uring true\n  }\n}";
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    const globalBlocks = reparsed.statements.filter((s) => s.kind === "globalBlock");
    expect(globalBlocks.length).toBe(1);
  });

  it("should round-trip host block with protocol through display", () => {
    const input = "http example.com {}";
    const config = parse(input);
    const formatted = display(config);
    const reparsed = parse(formatted);
    const hb = findHostBlocks(reparsed)[0];
    expect(hb.hosts[0].protocol).toBe("http");
    expect(hostPatternToString(hb.hosts[0])).toBe("example.com");
  });

  it("should reject number with trailing dot", () => {
    const input = "directive 3.";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should ignore comments inside match block", () => {
    const input = `
match curl_client {
    # comment here
    request.header.user_agent ~ "curl"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    expect(matchBlocks.length).toBe(1);
    const expr = matchBlocks[0].expressions[0];
    expect(isRegexExpr(expr)).toBe(true);
    expect(operandAsIdentifier(expr.left)?.join(".")).toBe("request.header.user_agent");
    expect(operandAsString(expr.right)).toBe("curl");
  });

  // ===========================================================================
  // Bare String Character Tests
  // ===========================================================================
  it("should parse percent-encoded bare string", () => {
    const input = "directive /path%20name";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("/path%20name");
  });

  it("should parse bare string with query params", () => {
    const input = "directive /path?a&b&c";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("/path?a&b&c");
  });

  it("should parse email bare string", () => {
    const input = "contact admin@example.com";
    const config = parse(input);
    const d = findDirectives(config, "contact")[0];
    expect(getStringArg(d, 0)).toBe("admin@example.com");
  });

  it("should parse bare string with IPv6 in URL", () => {
    const input = "proxy http://[::1]:8080/path";
    const config = parse(input);
    const d = findDirectives(config, "proxy")[0];
    expect(getStringArg(d, 0)).toBe("http://[::1]:8080/path");
  });

  it("should parse IPv6 inside host directive", () => {
    const input = `http localhost {
    host [::1]
}`;
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    const d = findDirectives(hb.block, "host")[0];
    expect(getStringArg(d, 0)).toBe("[::1]");
  });

  it("should parse IPv4 inside host directive", () => {
    const input = `http localhost {
    host 192.168.1.1
}`;
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    const d = findDirectives(hb.block, "host")[0];
    expect(getStringArg(d, 0)).toBe("192.168.1.1");
  });

  it("should parse IPv6 with port inside host directive", () => {
    const input = `http localhost {
    host [::1]:8080
}`;
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    const d = findDirectives(hb.block, "host")[0];
    expect(getStringArg(d, 0)).toBe("[::1]:8080");
  });

  it("should parse IPv4 with port inside host directive", () => {
    const input = `http localhost {
    host 192.168.1.1:8080
}`;
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    const d = findDirectives(hb.block, "host")[0];
    expect(getStringArg(d, 0)).toBe("192.168.1.1:8080");
  });

  it("should parse host block with protocol and IPv6 bare string", () => {
    const input = "http [::1]:8080 {}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].protocol).toBe("http");
    expect(hb.hosts[0].labels.kind).toBe("ipAddr");
    expect(hb.hosts[0].port).toBe(8080);
  });

  it("should parse host block with protocol and IPv6 without port", () => {
    const input = "tcp [::1] {}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].protocol).toBe("tcp");
    expect(hb.hosts[0].labels.kind).toBe("ipAddr");
    expect(hb.hosts[0].port).toBeNull();
  });

  it("should parse IPv6 host block", () => {
    const input = "[::1] {}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].labels.kind).toBe("ipAddr");
  });

  it("should parse IPv6 with port", () => {
    const input = "[2001:db8::1]:8080 {}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(hb.hosts[0].port).toBe(8080);
    expect(hb.hosts[0].labels.kind).toBe("ipAddr");
  });

  // ===========================================================================
  // Semicolon Delimiter Tests
  // ===========================================================================
  it("should allow semicolon delimiter between directives", () => {
    const input = "server_name example.com; enabled true";
    const config = parse(input);
    expect(findDirectives(config, "server_name").length).toBe(1);
    expect(getStringArg(findDirectives(config, "server_name")[0], 0)).toBe("example.com");
    expect(findDirectives(config, "enabled").length).toBe(1);
    expect(getBooleanArg(findDirectives(config, "enabled")[0], 0)).toBe(true);
  });

  it("should allow semicolon delimiter inside block", () => {
    const input = "example.com {\n    root /var/www; index index.html\n}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(findDirectives(hb.block, "root").length).toBe(1);
    expect(findDirectives(hb.block, "index").length).toBe(1);
  });

  it("should allow semicolon delimiter inside match block", () => {
    const input = `
match foo {
    a == b; c ~ "d"
}
`;
    const config = parse(input);
    const matchBlocks = findMatchBlocks(config);
    expect(matchBlocks.length).toBe(1);
    expect(matchBlocks[0].expressions.length).toBe(2);
  });

  // ===========================================================================
  // Jammed Token Rejection Tests
  // ===========================================================================
  it("should reject jammed tokens without whitespace", () => {
    const input = "directive 34[::1]34";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should accept jammed tokens with whitespace", () => {
    const input = "directive 34 [::1]34";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getIntegerArg(d, 0)).toBe(34);
    expect(getStringArg(d, 1)).toBe("[::1]:34");
  });

  it("should reject adjacent quoted strings", () => {
    const input = 'directive "a""a"';
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject jammed quoted string and number", () => {
    const input = 'directive "a"3.5';
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject jammed quoted string and boolean", () => {
    const input = 'directive "g"true';
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject jammed number with sign", () => {
    const input = "directive 80-443";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject jammed number with plus", () => {
    const input = "directive 3+3";
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should parse jammed plus-float as string", () => {
    const input = "directive +3.5+3.5";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("3.5+3.5");
  });

  it("should parse values with whitespace separators", () => {
    const input = 'directive 80 443 "a" "g" true +3.5 +3.5';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getIntegerArg(d, 0)).toBe(80);
    expect(getIntegerArg(d, 1)).toBe(443);
    expect(getStringArg(d, 2)).toBe("a");
    expect(getStringArg(d, 3)).toBe("g");
    expect(getBooleanArg(d, 4)).toBe(true);
  });

  // ===========================================================================
  // String Type Tests
  // ===========================================================================
  it("should reject invalid escape sequence", () => {
    const input = 'directive "\\z"';
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should reject hex escape sequence", () => {
    const input = 'directive "\\x41"';
    expect(() => parse(input)).toThrow(ParseError);
  });

  it("should parse valid escape sequences", () => {
    const input = 'directive "\\n\\r\\t\\\\"';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("\n\r\t\\");
  });

  it("should parse escaped quote", () => {
    const input = 'directive "hello \\"world\\""';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe('hello "world"');
  });

  it("should parse raw string", () => {
    const input = 'directive r"^/api/v1(?:/|$)"';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("^/api/v1(?:/|$)");
  });

  it("should keep backslashes literal in raw string", () => {
    const input = 'directive r"\\n\\r\\t"';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("\\n\\r\\t");
  });

  it("should parse empty raw string", () => {
    const input = 'directive r""';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("");
  });

  it("should parse raw string in match expression", () => {
    const input = `
match api_route {
    request.uri.path ~ r"^/api/v1(?:/|$)"
}
`;
    const config = parse(input);
    const mb = findMatchBlocks(config)[0];
    const right = mb.expressions[0].right;
    expect(operandAsString(right)).toBe("^/api/v1(?:/|$)");
  });

  it("should not interpolate raw string", () => {
    const input = 'directive r"{{env.HOST}}"';
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("{{env.HOST}}");
  });

  it("should reject escaped dollar in quoted string", () => {
    const input = 'directive "\\$"';
    expect(() => parse(input)).toThrow(ParseError);
  });

  // ===========================================================================
  // Line Continuation Tests
  // ===========================================================================
  it("should handle basic line continuation", () => {
    const input = "directive foo \\\n    bar";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("foo");
    expect(getStringArg(d, 1)).toBe("bar");
  });

  it("should handle line continuation with comment", () => {
    const input = "directive foo \\ # comment\n    bar";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("foo");
    expect(getStringArg(d, 1)).toBe("bar");
  });

  it("should handle multiple line continuations", () => {
    const input = "directive \\\n    foo \\\n    bar";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("foo");
    expect(getStringArg(d, 1)).toBe("bar");
  });

  it("should handle line continuation inside block", () => {
    const input = "example.com {\n    root /var/www \\\n        html\n}";
    const config = parse(input);
    const hb = findHostBlocks(config)[0];
    expect(findDirectives(hb.block, "root").length).toBe(1);
  });

  it("should treat backslash as bare string char when not followed by newline", () => {
    const input = "directive foo\\bar";
    const config = parse(input);
    const d = findDirectives(config, "directive")[0];
    expect(getStringArg(d, 0)).toBe("foo\\bar");
  });
});
