package com.suji.notes

import androidx.compose.ui.graphics.Color
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.VaultPinHasher
import com.suji.notes.ui.home.CoverMetaCache
import com.suji.notes.ui.home.NoteDisplayUtils
import com.suji.notes.ui.state.VaultDialogMode
import com.suji.notes.ui.state.VaultStateHolder
import com.suji.notes.ui.theme.MonetEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class Stage2HomeAndVaultTests {

    @Before
    fun resetCaches() {
        CoverMetaCache.clearForTest()
    }

    private fun note(
        id: String,
        title: String = "",
        preview: String = "",
        category: String = "",
        tags: List<String> = emptyList(),
        privacy: String = "",
        updatedAt: String = "2026-12-03T10:00:00Z"
    ) = NoteMetadata(
        id = id,
        title = title,
        preview = preview,
        category = category,
        tags = tags,
        privacy = privacy,
        updatedAt = updatedAt
    )

    @Test
    fun categoryTreeBuildsNestedHierarchyAndAccumulatesCounts() {
        val notes = listOf(
            note(id = "1", category = "交易笔记/Brahim/基础课程"),
            note(id = "2", category = "交易笔记/Brahim"),
            note(id = "3", category = "交易笔记"),
            note(id = "4", category = "")
        )
        val tree = NoteDisplayUtils.buildCategoryTree(notes, listOf("空分类", "交易笔记/Brahim/进阶"))
        assertEquals(listOf("交易笔记", "空分类"), tree.map { it.path })

        val trade = tree.first { it.path == "交易笔记" }
        assertEquals(1, trade.ownCount)
        assertEquals(3, trade.totalCount)
        assertEquals(1, trade.children.size)

        val brahim = trade.children.first()
        assertEquals("交易笔记/Brahim", brahim.path)
        assertEquals(1, brahim.ownCount)
        assertEquals(2, brahim.totalCount)
        assertEquals(listOf("交易笔记/Brahim/基础课程", "交易笔记/Brahim/进阶"), brahim.children.map { it.path })

        val flat = NoteDisplayUtils.flattenCategoryTree(tree)
        assertEquals(5, flat.size)
        assertEquals(
            listOf("交易笔记", "交易笔记/Brahim", "交易笔记/Brahim/基础课程"),
            NoteDisplayUtils.categoryAncestors("交易笔记/Brahim/基础课程")
        )
    }

    @Test
    fun maskedNoteTitleNeverLeaksPreviewAndDisplayPreviewStripsImages() {
        val maskedUntitled = note(
            id = "m1",
            title = "",
            preview = "秘密恢复码 448811",
            privacy = "masked"
        )
        assertEquals("私密笔记", NoteDisplayUtils.getDisplayTitle(maskedUntitled))

        val normalUntitled = note(
            id = "n1",
            title = "",
            preview = "![](images/a.png) <b>你好世界</b> &amp; 测试"
        )
        assertEquals("[图片] 你好世界 & 测试", NoteDisplayUtils.displayPreview(normalUntitled.preview))
        assertEquals("[图片] 你好世界 & 测试", NoteDisplayUtils.getDisplayTitle(normalUntitled))
        assertEquals("12-03", NoteDisplayUtils.formatShortDate("2026-12-03T10:15:00Z"))
        assertEquals("--", NoteDisplayUtils.formatShortDate("invalid"))
    }

    @Test
    fun coverMetaCacheClampsAspectAndProtectsMaskedCardsFromCoverPrism() {
        val wide = CoverMetaCache.putAspect("img/wide.jpg", 4000, 1000)
        val tall = CoverMetaCache.putAspect("img/tall.jpg", 400, 1200)
        assertEquals(1.90f, wide, 0.001f)
        assertEquals(1.25f, tall, 0.001f)
        assertEquals(1.90f, CoverMetaCache.getAspect("img/wide.jpg")!!, 0.001f)

        val redRgb = intArrayOf(220, 40, 40)
        val masked = note(id = "mask-1", privacy = "masked")
        val normal = note(id = "mask-1", privacy = "")

        val maskedColor = CoverMetaCache.resolveCardPrismTint(masked, redRgb, "#2d5a3d", false)
        val normalColor = CoverMetaCache.resolveCardPrismTint(normal, redRgb, "#2d5a3d", false)
        val fallbackColor = MonetEngine.deriveCardPrismColor("mask-1", "#2d5a3d", false)

        assertEquals(fallbackColor, maskedColor)
        assertNotEquals(maskedColor, normalColor)
    }

    @Test
    fun leadingCoverRespectsActualDocumentOrderForMarkdownAndPlainNotes() {
        assertTrue(CoverMetaCache.isLeadingCoverInContent("![](images/top.png)\n这是一段后续说明文字"))
        assertTrue(
            CoverMetaCache.isLeadingCoverInContent(
                "# 周末游记\n![](images/park.png)\n后面还有很多文字……",
                noteTitle = "周末游记"
            )
        )
        assertTrue(CoverMetaCache.isLeadingCoverInContent("今天拍到的晚霞\n![](images/sunset.png)"))
        assertTrue(CoverMetaCache.isLeadingCoverInContent("<div><img src=\"images/a.png\" /></div><div>配文说明</div>"))

        val buriedMd = """
            [ ] pc端的设置选项需要逐项排查对齐
            [ ] 瀑布流卡片的标题字体需要更粗更有骨力
            [ ] 长按卡片左右留白多一点方便点击关闭
            ![](images/late_screenshot.png)
        """.trimIndent()
        assertFalse(CoverMetaCache.isLeadingCoverInContent(buriedMd))

        val buriedHtml = "<div>第一段很长的文字记录了很多思考与待办事项超过三十个字以后才贴图</div><div><img src=\"images/end.png\" /></div>"
        assertFalse(CoverMetaCache.isLeadingCoverInContent(buriedHtml))
    }

    @Test
    fun vaultFirstMoveSetsPinAndMovesNoteWithoutJumpingIntoVault() {
        val vault = VaultStateHolder()
        var movedId: String? = null
        var enteredVault = false
        var savedHash: String? = null

        vault.requestMoveNoteToVault("n99", hasPin = false) { movedId = it }
        assertEquals(VaultDialogMode.SET_PIN, vault.state.value.dialogMode)
        assertNull(movedId)

        val hash = VaultPinHasher.hashPin("1357")
        vault.onPinSaved(
            newHash = hash,
            onPersistPinHash = { savedHash = it },
            onEnterVault = { enteredVault = true },
            onMoveNote = { movedId = it },
            onPinChangedOnly = {}
        )

        assertEquals(hash, savedHash)
        assertEquals("n99", movedId)
        assertFalse(enteredVault)
        assertFalse(vault.state.value.inVaultView)
        assertFalse(vault.state.value.vaultUnlocked)
        assertNull(vault.state.value.dialogMode)
    }

    @Test
    fun vaultChangePinDoesNotJumpIntoVaultAndUnlockLockCycleWorks() {
        val vault = VaultStateHolder()
        var enteredVault = false
        var pinChangedOnly = false

        vault.requestChangePin(hasPin = true)
        assertEquals(VaultDialogMode.CHANGE_PIN, vault.state.value.dialogMode)

        vault.onPinSaved(
            newHash = VaultPinHasher.hashPin("2468"),
            onPersistPinHash = {},
            onEnterVault = { enteredVault = true },
            onMoveNote = {},
            onPinChangedOnly = { pinChangedOnly = true }
        )
        assertTrue(pinChangedOnly)
        assertFalse(enteredVault)
        assertFalse(vault.state.value.inVaultView)

        vault.requestOpenVault(hasPin = true)
        assertEquals(VaultDialogMode.UNLOCK, vault.state.value.dialogMode)

        vault.onUnlockSuccess(onEnterVault = { enteredVault = true }, onMoveNote = {})
        assertTrue(enteredVault)
        assertTrue(vault.state.value.inVaultView)
        assertTrue(vault.state.value.vaultUnlocked)
        assertEquals(true to true, vault.vaultPair.value)

        assertTrue(vault.lockVault())
        assertFalse(vault.state.value.inVaultView)
        assertFalse(vault.state.value.vaultUnlocked)
        assertEquals(false to false, vault.vaultPair.value)
    }
}
