/** @jest-environment jsdom */
import "obsidian-test-mocks/jest-setup";
import { Setting, TextComponent, SettingGroup } from "obsidian";
import { SettingsTab } from "src/gui/settings-tab";
import { createSettings } from "../helpers/settings";

describe("SettingsTab - context separator", () => {
  test.each(["declarative", "legacy"])("loads and saves the separator through the %s settings UI", (mode) => {
    const settings = createSettings({ contextSeparator: " > " });
    const saveData = jest.fn(async () => {});
    const tab = Object.assign(Object.create(SettingsTab.prototype), {
      plugin: { settings, saveData },
      containerEl: document.createElement("div"),
    }) as SettingsTab;

    let control: TextComponent;
    const originalAddText = Setting.prototype.addText;
    const spy = jest.spyOn(Setting.prototype, "addText").mockImplementation(function (
      this: Setting,
      callback: (text: TextComponent) => unknown
    ) {
      return originalAddText.call(this, (text: TextComponent) => {
        callback(text);
        if (this.nameEl.textContent === "Context separator") control = text;
      });
    });

    try {
      if (mode === "declarative") {
        const definition = tab.getSettingDefinitions().find(
          (item) => "name" in item && item.name === "Context separator"
        );
        if (!definition || !("render" in definition) || !definition.render) {
          throw new Error("Missing context separator setting definition");
        }
        definition.render(new Setting(tab.containerEl).setName("Context separator"), {} as SettingGroup);
      } else {
        tab.display();
      }

      expect(control).toBeDefined();
      expect(control.getValue()).toBe(" > ");
      expect(saveData).not.toHaveBeenCalled();

      for (const value of ["  →  ", " | ", "<br>", "", " > "]) {
        control.setValue(value);
        expect(settings.contextSeparator).toBe(value);
        expect(saveData).toHaveBeenLastCalledWith(settings);
      }

      // Re-rendering must read the persisted custom string, not replace it.
      settings.contextSeparator = " / ";
      if (mode === "declarative") {
        const definition = tab.getSettingDefinitions().find(
          (item) => "name" in item && item.name === "Context separator"
        );
        if (definition && "render" in definition && definition.render) {
          definition.render(new Setting(tab.containerEl).setName("Context separator"), {} as SettingGroup);
        }
      } else {
        tab.display();
      }
      expect(control.getValue()).toBe(" / ");
    } finally {
      spy.mockRestore();
    }
  });
});
