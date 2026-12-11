/** @jest-environment jsdom */
import "obsidian-test-mocks/jest-setup";
import { Setting, TextComponent, SettingGroup, DropdownComponent, TextAreaComponent, ButtonComponent } from "obsidian";
import { SettingsTab } from "src/gui/settings-tab";
import { createSettings } from "../helpers/settings";
import { Anki } from "src/services/anki";
import { minimalCss, modernCss } from "src/conf/themes";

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

describe("SettingsTab - card appearance", () => {
  test.each(["declarative", "legacy"])("selects, saves and explicitly applies a theme using the %s UI", async (mode) => {
    const settings = createSettings();
    const saveData = jest.fn(async () => {});
    const tab = Object.assign(Object.create(SettingsTab.prototype), {
      plugin: { settings, saveData },
      containerEl: document.createElement("div"),
    }) as SettingsTab;
    let dropdown: DropdownComponent;
    let cssEditor: TextAreaComponent;
    let applyButton: ButtonComponent;
    const originalDropdown = Setting.prototype.addDropdown;
    const originalTextArea = Setting.prototype.addTextArea;
    const originalButton = Setting.prototype.addButton;
    const dropdownSpy = jest.spyOn(Setting.prototype, "addDropdown").mockImplementation(function (
      this: Setting,
      callback: (component: DropdownComponent) => unknown
    ) {
      return originalDropdown.call(this, (component: DropdownComponent) => {
        callback(component);
        if (this.nameEl.textContent === "Card theme") dropdown = component;
      });
    });
    const textSpy = jest.spyOn(Setting.prototype, "addTextArea").mockImplementation(function (
      this: Setting,
      callback: (component: TextAreaComponent) => unknown
    ) {
      return originalTextArea.call(this, (component: TextAreaComponent) => {
        callback(component);
        if (this.nameEl.textContent === "Custom CSS") cssEditor = component;
      });
    });
    const buttonSpy = jest.spyOn(Setting.prototype, "addButton").mockImplementation(function (
      this: Setting,
      callback: (component: ButtonComponent) => unknown
    ) {
      return originalButton.call(this, (component: ButtonComponent) => {
        callback(component);
        if (this.nameEl.textContent === "Apply theme to Anki") applyButton = component;
      });
    });
    const applySpy = jest.spyOn(Anki.prototype, "applyTheme").mockResolvedValue({
      updated: ["Obsidian-basic"], unchanged: [], failed: [],
    });

    try {
      if (mode === "declarative") {
        const group = tab.getSettingDefinitions().find(
          (item) => "heading" in item && item.heading === "Card appearance"
        );
        if (!group || !("items" in group)) throw new Error("Missing appearance group");
        for (const definition of group.items) {
          if ("render" in definition && definition.render && "name" in definition) {
            definition.render(new Setting(tab.containerEl).setName(definition.name), {} as SettingGroup);
          }
        }
      } else {
        tab.display();
      }
      expect(dropdown.getValue()).toBe("anki");
      expect(cssEditor.getValue()).toBe(minimalCss);
      expect(Array.from(dropdown.selectEl.options).map((option) => option.value)).toEqual([
        "anki", "minimal", "modern", "obsidian", "custom",
      ]);
      expect(saveData).not.toHaveBeenCalled();
      expect(applySpy).not.toHaveBeenCalled();

      const click = async () => {
        // The Obsidian test mock stores the button's registered callback.
        await (applyButton as unknown as { clickHandler: (event: Event) => Promise<void> }).clickHandler(new Event("click"));
      };
      await click();
      expect(applySpy).not.toHaveBeenCalled();
      dropdown.setValue("modern");
      expect(settings.cardTheme).toBe("modern");
      expect(saveData).toHaveBeenLastCalledWith(settings);
      expect(applySpy).not.toHaveBeenCalled();
      await click();
      expect(applySpy).toHaveBeenLastCalledWith(modernCss);
      dropdown.setValue("custom");
      cssEditor.setValue("  .card { color: teal; }\n");
      expect(settings.customCardCss).toBe("  .card { color: teal; }\n");
      expect(saveData).toHaveBeenLastCalledWith(settings);
      expect(applySpy).toHaveBeenCalledTimes(1);
      await click();
      expect(applySpy).toHaveBeenLastCalledWith(settings.customCardCss);
      cssEditor.setValue(" ");
      await click();
      expect(applySpy).toHaveBeenCalledTimes(2);
    } finally {
      dropdownSpy.mockRestore();
      textSpy.mockRestore();
      buttonSpy.mockRestore();
      applySpy.mockRestore();
    }
  });
});
