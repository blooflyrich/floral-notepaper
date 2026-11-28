import { describe, expect, it } from "vitest";
import {
  createRichHistory,
  pushRichHistory,
  redoRichHistory,
  undoRichHistory,
} from "./history";

describe("plainNote rich history", () => {
  it("删除录音后按一次撤销可完整恢复录音标签，再重做可再次移除", () => {
    const withAudio =
      '<audio src="audio/n1/a1.webm" controls></audio><div>正文内容</div>';
    const afterDelete = "<div>正文内容</div>";

    let h = createRichHistory(withAudio);
    h = pushRichHistory(h, afterDelete, { coalesce: false, now: 1000 });
    expect(h.index).toBe(1);

    const undone = undoRichHistory(h);
    expect(undone.html).toBe(withAudio);
    expect(undone.state.index).toBe(0);

    const redone = redoRichHistory(undone.state);
    expect(redone.html).toBe(afterDelete);
    expect(redone.state.index).toBe(1);
  });

  it("连续快速打字合并为一步，结构性操作独立成步", () => {
    let h = createRichHistory("a");
    h = pushRichHistory(h, "ab", { coalesce: true, now: 1000 });
    h = pushRichHistory(h, "abc", { coalesce: true, now: 1100 });
    expect(h.stack).toEqual(["a", "abc"]);

    h = pushRichHistory(h, 'abc<img src="images/n1/p.png" alt="">', {
      coalesce: false,
      now: 1150,
    });
    expect(h.stack.length).toBe(3);

    const step1 = undoRichHistory(h);
    expect(step1.html).toBe("abc");
    const step2 = undoRichHistory(step1.state);
    expect(step2.html).toBe("a");
  });

  it("撤销后产生新编辑会截断旧 redo 分支并尊重上限", () => {
    let h = createRichHistory("v0");
    h = pushRichHistory(h, "v1", { coalesce: false, now: 100 });
    h = pushRichHistory(h, "v2", { coalesce: false, now: 200 });
    h = undoRichHistory(h).state;
    h = pushRichHistory(h, "v1b", { coalesce: false, now: 300, maxEntries: 3 });
    expect(redoRichHistory(h).html).toBeNull();
    expect(h.stack).toEqual(["v0", "v1", "v1b"]);
  });
});
