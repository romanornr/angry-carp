/**
 * Records inline declarations that can hide content, without computing visibility.
 * Rspamd's visibility predicate needs resolved CSS masks and inherited values:
 * https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html_block.hxx#L263-L360
 * This independent collector preserves declaration evidence, including overridden values.
 * CSSTree supplies parsing and recovery rather than a local semicolon-splitting parser:
 * https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/syntax/node/DeclarationList.js
 */
import { ident, parse } from 'css-tree';

type HidingDeclaration = 'display:none' | 'visibility:hidden' | 'visibility:collapse' | 'opacity:0';

type Result = { kind: 'inspected'; declarations: HidingDeclaration[]; parseErrors: number }
  | { kind: 'unavailable'; reason: 'css_input_limit' | 'css_parse_failed' };

/** Accepts a decoded style attribute. Returns fixed labels, never CSS values or resource URLs. */
export function inspectHidingDeclarations(input: string): Result {
  if (input.length > 16_384) return { kind: 'unavailable', reason: 'css_input_limit' };
  let parseErrors = 0;
  let ast: ReturnType<typeof parse>;

  // CSSTree reuses parser state between synchronous calls. This callback must not reenter parse().
  // https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/parser/create.js#L112-L120
  try {
    ast = parse(input, { context: 'declarationList', onParseError() { parseErrors++; } });
  } catch {
    return { kind: 'unavailable', reason: 'css_parse_failed' };
  }

  if (ast.type !== 'DeclarationList') return { kind: 'unavailable', reason: 'css_parse_failed' };
  const declarations = new Set<HidingDeclaration>();

  for (const declaration of ast.children) {
    if (declaration.type !== 'Declaration' || declaration.value.type !== 'Value') continue;
    const property = ident.decode(declaration.property).toLowerCase();
    const values = declaration.value.children;
    if (values.size !== 1 || !values.first) continue;
    const value = values.first;

    if (value.type === 'Identifier') {
      const keyword = ident.decode(value.name).toLowerCase();
      if (property === 'display' && keyword === 'none') declarations.add('display:none');
      if (property === 'visibility' && keyword === 'hidden') declarations.add('visibility:hidden');
      if (property === 'visibility' && keyword === 'collapse') declarations.add('visibility:collapse');
    }

    if (property === 'opacity' && (value.type === 'Number' || value.type === 'Percentage') && Number(value.value) === 0) {
      declarations.add('opacity:0');
    }
  }

  return { kind: 'inspected', declarations: [...declarations], parseErrors };
}
