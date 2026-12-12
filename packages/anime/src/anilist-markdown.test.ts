import { describe, expect, it } from "vitest";

import { markdownToText } from "./anilist";

describe("markdownToText", () => {
  it("unwraps bold labels and hides spoilers, inline or across lines", () => {
    const markdown = [
      "__Devil Fruit:__ Gomu Gomu no Mi (Rubber-Rubber Fruit) ",
      "__Devil Fruit Type:__ Paramecia",
      "~!__True Devil Fruit:__ Hito Hito no Mi",
      "__True Devil Fruit Type:__ Mythical Zoan!~",
      "__Bounty:__  ~!3,000,000,000!~",
      "",
      "Luffy is the captain of the Straw Hat Pirates.  ",
    ].join("\n");
    expect(markdownToText(markdown)).toBe(
      [
        "Devil Fruit: Gomu Gomu no Mi (Rubber-Rubber Fruit)",
        "Devil Fruit Type: Paramecia",
        "(spoiler)",
        "Bounty: (spoiler)",
        "",
        "Luffy is the captain of the Straw Hat Pirates.",
      ].join("\n")
    );
  });

  it("keeps link text and drops emphasis marks, but not underscores inside words", () => {
    expect(
      markdownToText(
        "Recruited by [Luffy](https://anilist.co/character/40/Luffy-Monkey). Uses _santoryu_ and **three** ~~two~~ swords; snake_case stays."
      )
    ).toBe("Recruited by Luffy. Uses santoryu and three two swords; snake_case stays.");
  });

  it("handles doubled bold marks and synopsis HTML", () => {
    expect(markdownToText("What makes it special is how ____fun____ it is.")).toBe(
      "What makes it special is how fun it is."
    );
    expect(markdownToText("__\nPlot (9/10)\nThe premise is simple.")).toBe("Plot (9/10)\nThe premise is simple.");
    expect(markdownToText("Gold Roger was the Pirate King.<br><br>\n<i>(Source: Crunchyroll)</i>")).toBe(
      "Gold Roger was the Pirate King.\n\n(Source: Crunchyroll)"
    );
  });

  it("removes headings, embedded media, HTML line breaks and extra blank lines", () => {
    expect(markdownToText("# Profile\nimg220(https://example.com/a.png)\n\n\n\n~~~Centred~~~<br>Text")).toBe(
      "Profile\n\nCentred\nText"
    );
  });

  it("returns undefined when there is nothing to show", () => {
    expect(markdownToText(null)).toBeUndefined();
    expect(markdownToText("  img(https://example.com/a.png)  ")).toBeUndefined();
  });
});
