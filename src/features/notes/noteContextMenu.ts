import { t, type TFunction } from "i18next";

export type NoteContextMenuAction = "pin" | "tags" | "poster" | "export" | "move" | "delete";

export interface NoteContextMenuItem {
  action: NoteContextMenuAction;
  label: string;
  tone?: "danger";
}

export function getNoteContextMenuItems(
  translate: TFunction = t,
  isPinned = false,
): NoteContextMenuItem[] {
  return [
    {
      action: "pin",
      label: isPinned
        ? translate("noteMenu.unpin", { defaultValue: "取消置顶" })
        : translate("noteMenu.pin", { defaultValue: "置顶笔记" }),
    },
    {
      action: "tags",
      label: translate("noteMenu.manageTags", { defaultValue: "管理印签（标签）…" }),
    },
    {
      action: "poster",
      label: translate("noteMenu.poster", { defaultValue: "生成花笺长图" }),
    },
    {
      action: "export",
      label: translate("noteMenu.export", { defaultValue: "导出 Markdown" }),
    },
    {
      action: "move",
      label: translate("noteMenu.moveToCategory", { defaultValue: "移动到分类…" }),
    },
    {
      action: "delete",
      label: translate("noteMenu.delete", { defaultValue: "删除笔记" }),
      tone: "danger",
    },
  ];
}
