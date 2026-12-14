import assert from "node:assert/strict";

export function watchDesktop(page) {
  const errors = [];
  const log = message => { if (message.type() === "error") errors.push(message.location().url + " " + message.text()); };
  const report = error => errors.push(error.message);
  page.on("console", log);
  page.on("pageerror", report);
  return {
    async check(name, ...controls) {
      assert.deepEqual(page.viewportSize(), { width: 1440, height: 900 });
      for (const control of controls) {
        await control.waitFor({ state: "visible" });
        const state = await control.evaluate(element => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return {
            fits: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
            visible: element.contains(hit) && style.opacity !== "0" && style.color !== style.backgroundColor
              && style.color !== "rgba(0, 0, 0, 0)",
          };
        });
        assert.deepEqual(state, { fits: true, visible: true }, name + " " + control);
      }
      const overflow = await page.evaluate(() => [...document.querySelectorAll("html, body, main, [role=dialog], aside, form, [role=region]")]
        .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => [el.tagName, el.getAttribute("aria-label"), el.scrollWidth, el.clientWidth]));
      assert.deepEqual(overflow, [], name);
      assert.deepEqual(errors, [], name);
    },
    stop() {
      page.off("console", log);
      page.off("pageerror", report);
      assert.deepEqual(errors, []);
    },
  };
}
