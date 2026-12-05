package com.suji.notes.ui.home

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import com.suji.notes.core.NoteMetadata

/**
 * 分类树节点（1:1 对齐 v3.2.2 `noteUtils.ts::CategoryNode`）：
 * `A/B/C` 路径按 `/` 拆成层级并递归累加子分类笔记数。
 */
@Immutable
data class CategoryNode(
    val path: String,
    val name: String,
    val depth: Int,
    val ownCount: Int,
    val totalCount: Int,
    val children: List<CategoryNode>
)

object NoteDisplayUtils {

    private val mdImageRe = Regex("""!\[[^\]]*]\([^)]*\)""")
    private val mdImageTruncRe = Regex("""!\[[^\]]*]\([^)]*$""")
    private val htmlImgRe = Regex("""<img\b[^>]*>""", RegexOption.IGNORE_CASE)
    private val htmlTagRe = Regex("""<[^>\n]*>""")
    private val wsRe = Regex("""\s+""")

    /** 1:1 复刻 `noteUtils.ts::displayPreview`：过滤残留图片标记与 HTML 标签，避免瀑布流露出源码。 */
    fun displayPreview(preview: String): String {
        if (preview.isBlank()) return ""
        val cleaned = preview
            .replace(mdImageRe, " [图片] ")
            .replace(mdImageTruncRe, " [图片] ")
            .replace(htmlImgRe, " [图片] ")
            .replace(htmlTagRe, " ")
            .replace("&nbsp;", " ")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
        return cleaned.trim().replace(wsRe, " ")
    }

    /** 1:1 复刻 `noteUtils.ts::getDisplayTitle`：防窥笔记绝不回退展示正文摘要！ */
    fun getDisplayTitle(
        note: NoteMetadata,
        untitledLabel: String = "无标题笔记",
        privateLabel: String = "私密笔记"
    ): String {
        val t = note.title.trim()
        if (t.isNotEmpty()) return t
        if (note.isMasked) return privateLabel
        val p = displayPreview(note.preview)
        if (p.isNotEmpty()) return p.take(20)
        return untitledLabel
    }

    /** 解析 ISO-8601 时间戳为简洁 `MM-dd`（兼容毫秒与时区后缀，避免依赖 java.time minSdk 26）。 */
    fun formatShortDate(iso: String): String {
        if (iso.length < 10) return "--"
        val month = iso.substring(5, 7)
        val day = iso.substring(8, 10)
        if (month.all { it.isDigit() } && day.all { it.isDigit() }) {
            return "$month-$day"
        }
        return "--"
    }

    /** 构建 1B 多级嵌套分类树（合并全部注册目录与真实笔记路径，按字典序稳定排列并自底向上汇总计数）。 */
    fun buildCategoryTree(
        notes: List<NoteMetadata>,
        allCategories: List<String> = emptyList()
    ): List<CategoryNode> {
        val paths = LinkedHashSet<String>()
        fun addPath(value: String) {
            val parts = value.split('/').map { it.trim() }.filter { it.isNotEmpty() }
            for (i in 1..parts.size) {
                paths.add(parts.subList(0, i).joinToString("/"))
            }
        }
        for (c in allCategories) addPath(c)
        for (n in notes) addPath(n.category)

        class MutableNode(
            val path: String,
            val name: String,
            val depth: Int,
            var ownCount: Int = 0,
            val children: MutableList<MutableNode> = mutableListOf()
        )

        val roots = mutableListOf<MutableNode>()
        val byPath = HashMap<String, MutableNode>()
        for (path in paths.sorted()) {
            val parts = path.split('/')
            val node = MutableNode(
                path = path,
                name = parts.last(),
                depth = parts.size - 1
            )
            byPath[path] = node
            val parentPath = if (parts.size > 1) parts.dropLast(1).joinToString("/") else ""
            val parent = if (parentPath.isNotEmpty()) byPath[parentPath] else null
            if (parent != null) parent.children.add(node) else roots.add(node)
        }

        for (note in notes) {
            val clean = note.category.split('/').map { it.trim() }.filter { it.isNotEmpty() }.joinToString("/")
            byPath[clean]?.let { it.ownCount += 1 }
        }

        fun freeze(m: MutableNode): CategoryNode {
            val frozenChildren = m.children.map(::freeze)
            val total = m.ownCount + frozenChildren.sumOf { it.totalCount }
            return CategoryNode(
                path = m.path,
                name = m.name,
                depth = m.depth,
                ownCount = m.ownCount,
                totalCount = total,
                children = frozenChildren
            )
        }
        return roots.map(::freeze)
    }

    fun flattenCategoryTree(roots: List<CategoryNode>): List<CategoryNode> {
        val out = mutableListOf<CategoryNode>()
        fun walk(list: List<CategoryNode>) {
            for (node in list) {
                out.add(node)
                if (node.children.isNotEmpty()) walk(node.children)
            }
        }
        walk(roots)
        return out
    }

    /** `A/B/C` → `["A", "A/B", "A/B/C"]`，供面包屑跳转与搜索自动展开祖先目录。 */
    fun categoryAncestors(category: String): List<String> {
        val parts = category.split('/').map { it.trim() }.filter { it.isNotEmpty() }
        val out = mutableListOf<String>()
        for (i in 1..parts.size) {
            out.add(parts.subList(0, i).joinToString("/"))
        }
        return out
    }

    /** 多关键词搜索高亮渲染（1:1 对齐 `NoteCardWall.tsx::highlightText`）。 */
    fun buildHighlightedText(
        text: String,
        query: String,
        highlightBg: Color,
        highlightFg: Color
    ): AnnotatedString {
        val terms = query.trim().split(wsRe).filter { it.isNotEmpty() }
        if (text.isEmpty() || terms.isEmpty()) return AnnotatedString(text)
        val escaped = terms.joinToString("|") { Regex.escape(it) }
        val regex = runCatching { Regex(escaped, RegexOption.IGNORE_CASE) }.getOrNull()
            ?: return AnnotatedString(text)
        val matches = regex.findAll(text).toList()
        if (matches.isEmpty()) return AnnotatedString(text)
        return buildAnnotatedString {
            var cursor = 0
            for (m in matches) {
                if (m.range.first > cursor) {
                    append(text.substring(cursor, m.range.first))
                }
                val start = length
                append(text.substring(m.range.first, m.range.last + 1))
                addStyle(
                    SpanStyle(
                        background = highlightBg,
                        color = highlightFg,
                        fontWeight = FontWeight.Medium
                    ),
                    start,
                    length
                )
                cursor = m.range.last + 1
            }
            if (cursor < text.length) {
                append(text.substring(cursor))
            }
        }
    }
}
