/** A source location (line and column) for error reporting. */
export type Span = {
  readonly line: number;
  readonly column: number;
};

/** Creates a new Span. */
export function span(line: number, column: number): Span {
  return { line, column };
}
