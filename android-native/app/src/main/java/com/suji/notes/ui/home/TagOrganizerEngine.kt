package com.suji.notes.ui.home

import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.theme.normalizeTag

enum class TagSortMode(val id: String) {
    FREQUENCY("frequency"),
    HIERARCHY("hierarchy"),
    NAME("name");

    companion object {
        fun fromId(id: String): TagSortMode = entries.firstOrNull { it.id == id } ?: FREQUENCY
    }
}

data class TagHierarchyGroup(
    val root: String,
    val rootStat: Pair<String, Int>?,
    val children: List<Pair<String, Int>>,
    val totalMentions: Int,
    val hasPinned: Boolean
)

/**
 * 纯函数印签整理与排序引擎（供主页筛选轨与底部印签抽屉复用，100% JVM 单测覆盖）。
 */
object TagOrganizerEngine {

    /**
     * 主页单行轨三段排序：已选印签 → 置顶常用（保持同步顺序，仅提权当前作用域内真实存在的印签）→ 其余频次降序。
     */
    fun orderTagsForRibbon(
        stats: List<Pair<String, Int>>,
        selectedTags: Set<String>,
        pinnedTags: List<String>
    ): List<Pair<String, Int>> {
        val byKey = LinkedHashMap<String, Pair<String, Int>>(stats.size)
        for (stat in stats) {
            byKey[stat.first.lowercase()] = stat
        }
        val used = HashSet<String>(stats.size)
        val ordered = ArrayList<Pair<String, Int>>(stats.size)

        for (raw in selectedTags) {
            val key = normalizeTag(raw).lowercase()
            val hit = byKey[key]
            if (hit != null && used.add(key)) ordered.add(hit)
        }
        for (raw in pinnedTags) {
            val key = normalizeTag(raw).lowercase()
            val hit = byKey[key]
            if (hit != null && used.add(key)) ordered.add(hit)
        }
        for (stat in stats) {
            val key = stat.first.lowercase()
            if (used.add(key)) ordered.add(stat)
        }
        return ordered
    }

    fun resolveScopedPinnedStats(
        stats: List<Pair<String, Int>>,
        pinnedTags: List<String>
    ): List<Pair<String, Int>> {
        val byKey = stats.associateBy { it.first.lowercase() }
        val seen = HashSet<String>()
        val out = ArrayList<Pair<String, Int>>()
        for (raw in pinnedTags) {
            val key = normalizeTag(raw).lowercase()
            if (key.isEmpty() || !seen.add(key)) continue
            byKey[key]?.let(out::add)
        }
        return out
    }

    fun filterTagStats(stats: List<Pair<String, Int>>, query: String): List<Pair<String, Int>> {
        val q = query.trim().trimStart('#').lowercase()
        if (q.isEmpty()) return stats
        return stats.filter { it.first.lowercase().contains(q) }
    }

    fun sortTagStats(
        stats: List<Pair<String, Int>>,
        mode: TagSortMode,
        pinnedTags: List<String>
    ): List<Pair<String, Int>> {
        val pinOrder = LinkedHashMap<String, Int>()
        pinnedTags.forEachIndexed { idx, raw ->
            val key = normalizeTag(raw).lowercase()
            if (key.isNotEmpty()) pinOrder.putIfAbsent(key, idx)
        }
        return stats.sortedWith(Comparator { a, b ->
            val pa = pinOrder[a.first.lowercase()]
            val pb = pinOrder[b.first.lowercase()]
            if (pa != null && pb != null && pa != pb) return@Comparator pa - pb
            if (pa != null) return@Comparator -1
            if (pb != null) return@Comparator 1
            if (mode == TagSortMode.NAME) {
                a.first.lowercase().compareTo(b.first.lowercase())
            } else {
                val cmp = b.second.compareTo(a.second)
                if (cmp != 0) cmp else a.first.lowercase().compareTo(b.first.lowercase())
            }
        })
    }

    fun groupTagsByHierarchy(
        stats: List<Pair<String, Int>>,
        pinnedTags: List<String>
    ): List<TagHierarchyGroup> {
        val pinSet = pinnedTags.map { normalizeTag(it).lowercase() }.filter { it.isNotEmpty() }.toSet()
        class Acc(
            var root: String,
            var rootStat: Pair<String, Int>? = null,
            val children: MutableList<Pair<String, Int>> = mutableListOf(),
            var totalMentions: Int = 0,
            var hasPinned: Boolean = false
        )
        val map = LinkedHashMap<String, Acc>()
        for (stat in stats) {
            val slashIdx = stat.first.indexOf('/')
            val rootName = if (slashIdx > 0) stat.first.substring(0, slashIdx) else stat.first
            val rootKey = rootName.lowercase()
            val acc = map.getOrPut(rootKey) { Acc(root = rootName) }
            if (slashIdx > 0) {
                acc.children.add(stat)
            } else {
                acc.rootStat = stat
                acc.root = stat.first
            }
            acc.totalMentions += stat.second
            if (pinSet.contains(stat.first.lowercase())) {
                acc.hasPinned = true
            }
        }
        return map.values
            .map { acc ->
                TagHierarchyGroup(
                    root = acc.root,
                    rootStat = acc.rootStat,
                    children = acc.children.sortedWith(
                        compareByDescending<Pair<String, Int>> { it.second }.thenBy { it.first.lowercase() }
                    ),
                    totalMentions = acc.totalMentions,
                    hasPinned = acc.hasPinned
                )
            }
            .sortedWith(
                compareByDescending<TagHierarchyGroup> { it.hasPinned }
                    .thenByDescending { it.children.isNotEmpty() }
                    .thenByDescending { it.totalMentions }
                    .thenBy { it.root.lowercase() }
            )
    }

    fun togglePinnedTagList(pinnedTags: List<String>, targetTag: String): List<String> {
        val clean = normalizeTag(targetTag)
        if (clean.isEmpty()) return pinnedTags
        val key = clean.lowercase()
        val exists = pinnedTags.any { normalizeTag(it).lowercase() == key }
        return if (exists) {
            pinnedTags.filterNot { normalizeTag(it).lowercase() == key }
        } else {
            pinnedTags + clean
        }
    }

    fun movePinnedTag(pinnedTags: List<String>, targetTag: String, delta: Int): List<String> {
        val key = normalizeTag(targetTag).lowercase()
        val idx = pinnedTags.indexOfFirst { normalizeTag(it).lowercase() == key }
        if (idx < 0) return pinnedTags
        val nextIdx = idx + delta
        if (nextIdx !in pinnedTags.indices) return pinnedTags
        val copy = pinnedTags.toMutableList()
        val item = copy.removeAt(idx)
        copy.add(nextIdx, item)
        return copy
    }

    fun countChildTags(stats: List<Pair<String, Int>>, parentTag: String): Int {
        val parentLower = normalizeTag(parentTag).lowercase()
        if (parentLower.isEmpty()) return 0
        val prefix = "$parentLower/"
        return stats.count { it.first.lowercase().startsWith(prefix) }
    }

    fun countAffectedNotesForTag(
        notes: List<NoteMetadata>,
        targetTag: String,
        includeChildren: Boolean
    ): Int {
        val targetLower = normalizeTag(targetTag).lowercase()
        if (targetLower.isEmpty()) return 0
        val prefix = "$targetLower/"
        return notes.count { note ->
            note.tags.any { raw ->
                val lower = normalizeTag(raw).lowercase()
                lower == targetLower || (includeChildren && lower.startsWith(prefix))
            }
        }
    }

    fun remapSelectedTagsAfterRename(
        selectedTags: Set<String>,
        oldTag: String,
        newTag: String,
        includeChildren: Boolean
    ): Set<String> {
        val oldClean = normalizeTag(oldTag)
        val newClean = normalizeTag(newTag)
        if (oldClean.isEmpty() || newClean.isEmpty()) return selectedTags
        val oldSegs = oldClean.split('/').map { it.lowercase() }
        val seen = LinkedHashMap<String, String>()
        for (raw in selectedTags) {
            val clean = normalizeTag(raw)
            if (clean.isEmpty()) continue
            val segs = clean.split('/')
            val mapped = if (
                segs.size >= oldSegs.size &&
                oldSegs.indices.all { i -> segs[i].lowercase() == oldSegs[i] }
            ) {
                when {
                    segs.size == oldSegs.size -> newClean
                    includeChildren -> "$newClean/${segs.drop(oldSegs.size).joinToString("/")}"
                    else -> clean
                }
            } else {
                clean
            }
            seen.putIfAbsent(mapped.lowercase(), mapped)
        }
        return seen.values.toSet()
    }

    fun remapSelectedTagsAfterDelete(
        selectedTags: Set<String>,
        targetTag: String,
        includeChildren: Boolean
    ): Set<String> {
        val clean = normalizeTag(targetTag)
        if (clean.isEmpty()) return selectedTags
        val targetSegs = clean.split('/').map { it.lowercase() }
        return selectedTags.filterTo(LinkedHashSet()) { raw ->
            val norm = normalizeTag(raw)
            if (norm.isEmpty()) return@filterTo false
            val segs = norm.split('/')
            if (segs.size < targetSegs.size) return@filterTo true
            if (!includeChildren && segs.size != targetSegs.size) return@filterTo true
            !targetSegs.indices.all { i -> segs[i].lowercase() == targetSegs[i] }
        }
    }

    /** 拆分印签所属分组与叶子名（如 `工作/周报` -> `Pair("工作", "周报")`）。 */
    fun splitTagGroupAndLeaf(tag: String): Pair<String, String> {
        val clean = normalizeTag(tag)
        val slashIdx = clean.lastIndexOf('/')
        return if (slashIdx <= 0) "" to clean else clean.substring(0, slashIdx) to clean.substring(slashIdx + 1)
    }

    /** 收集当前作用域内已存在的分组大类前缀（按出现频次降序）。 */
    fun collectExistingTagGroups(stats: List<Pair<String, Int>>): List<String> {
        val counts = LinkedHashMap<String, Pair<String, Int>>()
        for ((tag, cnt) in stats) {
            val firstSlash = tag.indexOf('/')
            if (firstSlash <= 0) continue
            val root = tag.substring(0, firstSlash)
            val fullPrefix = tag.substring(0, tag.lastIndexOf('/'))
            val candidates = if (fullPrefix == root) listOf(root) else listOf(root, fullPrefix)
            for (c in candidates) {
                val key = c.lowercase()
                val prev = counts[key]
                counts[key] = if (prev == null) c to cnt else prev.first to (prev.second + cnt)
            }
        }
        return counts.values
            .sortedWith(compareByDescending<Pair<String, Int>> { it.second }.thenBy { it.first.lowercase() })
            .map { it.first }
    }

    /** 根据目标分组名拼出归组后的完整印签名（`groupName` 为空表示移出分组恢复叶子名）。 */
    fun buildGroupedTagName(tag: String, groupName: String): String {
        val (_, leaf) = splitTagGroupAndLeaf(tag)
        if (leaf.isEmpty()) return ""
        val cleanGroup = normalizeTag(groupName)
        return if (cleanGroup.isEmpty()) leaf else normalizeTag("$cleanGroup/$leaf")
    }
}
