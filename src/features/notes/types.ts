/** v1.2.8：markdown = 源码编辑（默认，兼容历史笔记）；plain = 普通笔记（富文本、图片内联显示）。 */
export type NoteKind = "markdown" | "plain";

export interface NoteMetadata {
  id: string;
  title: string;
  fileName: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  wordCount: number;
  preview: string;
  /** 旧版数据可能缺该字段，读取时按 markdown 处理。 */
  kind?: NoteKind;
}

export interface Note extends Omit<NoteMetadata, "preview"> {
  content: string;
}

export interface SaveNoteRequest {
  title: string;
  content: string;
  category: string;
  kind?: NoteKind;
}

export interface ExternalFile {
  id: string;
  title: string;
  filePath: string;
}
