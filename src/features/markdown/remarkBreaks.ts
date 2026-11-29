import type { Break, PhrasingContent, Root, Text } from "mdast";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

const NEWLINE_RE = /[ \t]*\r?\n/g;

/**
 * 将 Markdown 段落/列表/引用内的单次换行（soft break）转为 `<br />`（hard break）。
 * 解决用户编辑 `1.xxx\n2.xxx\n3.xxx` 时预览区被 CommonMark 合并成同一行的问题。
 * 必须放在 `remarkAlerts` 之后，避免拆散 `[!NOTE]\n` 提示块标记。
 */
const remarkBreaks: Plugin<[], Root> = () => (tree) => {
  visit(tree, "text", (node: Text, index, parent) => {
    if (!parent || typeof index !== "number") return;
    if (!node.value.includes("\n")) return;

    const parts: PhrasingContent[] = [];
    let lastIndex = 0;
    NEWLINE_RE.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = NEWLINE_RE.exec(node.value)) !== null) {
      if (match.index > lastIndex) {
        parts.push({ type: "text", value: node.value.slice(lastIndex, match.index) });
      }
      parts.push({ type: "break" } satisfies Break);
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < node.value.length) {
      parts.push({ type: "text", value: node.value.slice(lastIndex) });
    }

    if (parts.length > 0) {
      parent.children.splice(index, 1, ...(parts as typeof parent.children));
      return index + parts.length;
    }
    return undefined;
  });
};

export default remarkBreaks;
