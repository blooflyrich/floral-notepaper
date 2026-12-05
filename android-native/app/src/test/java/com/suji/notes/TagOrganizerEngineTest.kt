package com.suji.notes

import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.home.TagOrganizerEngine
import com.suji.notes.ui.home.TagSortMode
import com.suji.notes.ui.state.HomeFilterEngine
import com.suji.notes.ui.state.HomeFilterQuery
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TagOrganizerEngineTest {

    private fun note(id: String, tags: List<String>, privacy: String = "") = NoteMetadata(
        id = id,
        title = "Note $id",
        tags = tags,
        privacy = privacy
    )

    @Test
    fun `ribbon orders active then pinned then remaining and never leaks out-of-scope pins`() {
        val notes = listOf(
            note("1", listOf("高频", "常用B")),
            note("2", listOf("高频", "常用A")),
            note("3", listOf("高频", "已选")),
            note("4", listOf("私密独有"), privacy = "vault")
        )
        val derived = HomeFilterEngine.compute(
            allNotes = notes,
            inVaultView = false,
            vaultUnlocked = false,
            filter = HomeFilterQuery(selectedTags = setOf("已选")),
            pinnedTags = listOf("私密独有", "常用B", "常用A")
        )
        assertEquals(listOf("已选", "常用B", "常用A", "高频"), derived.ribbonTags.map { it.first })
        assertEquals(listOf("常用B", "常用A"), TagOrganizerEngine.resolveScopedPinnedStats(derived.scopedTags, derived.pinnedTags).map { it.first })
    }

    @Test
    fun `hierarchy grouping search sort and reorder work consistently`() {
        val notes = listOf(
            note("1", listOf("交易", "交易/早盘", "日常")),
            note("2", listOf("交易/复盘", "灵感"))
        )
        val stats = HomeFilterEngine.collectNormalizedTagStats(notes)
        assertEquals(2, TagOrganizerEngine.countChildTags(stats, "交易"))
        assertEquals(2, TagOrganizerEngine.countAffectedNotesForTag(notes, "交易", includeChildren = true))
        assertEquals(1, TagOrganizerEngine.countAffectedNotesForTag(notes, "交易", includeChildren = false))
        assertEquals(listOf("交易/早盘"), TagOrganizerEngine.filterTagStats(stats, "#早盘").map { it.first })

        val sortedByName = TagOrganizerEngine.sortTagStats(stats, TagSortMode.NAME, listOf("日常"))
        assertEquals("日常", sortedByName.first().first)

        val groups = TagOrganizerEngine.groupTagsByHierarchy(stats, listOf("日常"))
        assertEquals("日常", groups.first().root)
        val trade = groups.first { it.root == "交易" }
        assertEquals("交易", trade.rootStat?.first)
        assertEquals(setOf("交易/早盘", "交易/复盘"), trade.children.map { it.first }.toSet())

        var pins = TagOrganizerEngine.togglePinnedTagList(emptyList(), "复盘")
        pins = TagOrganizerEngine.togglePinnedTagList(pins, "灵感")
        assertEquals(listOf("灵感", "复盘"), TagOrganizerEngine.movePinnedTag(pins, "灵感", -1))
        assertEquals(listOf("灵感"), TagOrganizerEngine.togglePinnedTagList(pins, "复盘"))
    }

    @Test
    fun `rename and delete remap active selected tags cleanly`() {
        val renamed = TagOrganizerEngine.remapSelectedTagsAfterRename(
            selectedTags = setOf("交易", "交易/早盘", "日常"),
            oldTag = "交易",
            newTag = "投资",
            includeChildren = true
        )
        assertEquals(setOf("投资", "投资/早盘", "日常"), renamed)

        val renamedParentOnly = TagOrganizerEngine.remapSelectedTagsAfterRename(
            selectedTags = setOf("交易", "交易/早盘"),
            oldTag = "交易",
            newTag = "投资",
            includeChildren = false
        )
        assertEquals(setOf("投资", "交易/早盘"), renamedParentOnly)

        val deleted = TagOrganizerEngine.remapSelectedTagsAfterDelete(
            selectedTags = setOf("投资", "投资/早盘", "日常"),
            targetTag = "投资",
            includeChildren = true
        )
        assertEquals(setOf("日常"), deleted)
        assertTrue(TagOrganizerEngine.remapSelectedTagsAfterDelete(setOf("日常"), "日常", true).isEmpty())
    }

    @Test
    fun `grouping helpers split collect and build grouped tag names cleanly`() {
        val stats = listOf("交易/早盘" to 3, "交易/复盘" to 2, "日常" to 5)
        assertEquals(listOf("交易"), TagOrganizerEngine.collectExistingTagGroups(stats))
        assertEquals("工作" to "周报", TagOrganizerEngine.splitTagGroupAndLeaf("工作/周报"))
        assertEquals("" to "周报", TagOrganizerEngine.splitTagGroupAndLeaf("周报"))
        assertEquals("工作/周报", TagOrganizerEngine.buildGroupedTagName("周报", "工作"))
        assertEquals("新组/周报", TagOrganizerEngine.buildGroupedTagName("旧组/周报", "新组"))
        assertEquals("周报", TagOrganizerEngine.buildGroupedTagName("工作/周报", ""))
    }
}
