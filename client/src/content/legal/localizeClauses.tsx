import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Trans } from "react-i18next";

const clauseTags = new Set(["h1", "h2", "h3", "h4", "p", "li"]);

/**
 * Reuse the English document's section, list and paragraph markup. Each
 * translated line corresponds to one source clause in document order.
 */
export function localizeClauses(
  document: ReactElement,
  copy: string,
  components: Record<string, ReactElement>,
): ReactElement {
  const clauses = copy.trimEnd().split("\n");
  let index = 0;

  function localize(node: ReactNode): ReactNode {
    if (!isValidElement<{ children?: ReactNode }>(node)) return node;
    if (typeof node.type === "string" && clauseTags.has(node.type)) {
      const clause = clauses[index++];
      return cloneElement(node, {}, <Trans defaults={clause} components={components} />);
    }
    if (node.props.children === undefined) return node;
    return cloneElement(node, {}, Children.map(node.props.children, localize));
  }

  const translated = localize(document) as ReactElement;
  return index === clauses.length ? translated : document;
}
