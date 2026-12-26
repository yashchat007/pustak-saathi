import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { bookAwarePlaceholders, companionCopy } from "../lib/companion-copy";
import { OUTPUT_LANGUAGE_IDS, languageHasScript } from "../lib/languages";
import { spoilerSafeExcerpt } from "../lib/qa";
import { parseRecallJson } from "../lib/recall";
import {
  GOAL_MINUTE_OPTIONS,
  getWeekDaysProgress,
  resolutionDateStamp,
} from "../components/reading-goal";

test("companionCopy covers all 10 languages with no em dashes or forbidden words", () => {
  for (const id of OUTPUT_LANGUAGE_IDS) {
    const copy = companionCopy(id);
    assert.equal(copy.demoSteps.length, 4, `${id} should have 4 demo steps`);
    assert.equal(copy.weekdays.length, 7, `${id} should have 7 weekday labels`);
    const flatValues: string[] = [];
    for (const [key, value] of Object.entries(copy)) {
      if (typeof value === "string") {
        assert.ok(value.trim().length > 0, `${id}.${key} should be non-empty`);
        flatValues.push(value);
      } else if (Array.isArray(value)) {
        for (const entry of value) {
          if (typeof entry === "string") {
            assert.ok(entry.trim().length > 0, `${id}.${key} entry should be non-empty`);
            flatValues.push(entry);
          } else if (entry && typeof entry === "object") {
            assert.ok(entry.title.trim().length > 0, `${id}.demoSteps title should be non-empty`);
            assert.ok(entry.body.trim().length > 0, `${id}.demoSteps body should be non-empty`);
            flatValues.push(entry.title, entry.body);
          }
        }
      }
    }
    for (const text of flatValues) {
      assert.ok(!text.includes("\u2014"), `${id} copy must not contain em dash: ${text}`);
      assert.ok(!/smriti/i.test(text), `${id} copy must not contain forbidden word: ${text}`);
    }
    assert.ok(
      languageHasScript(copy.recallTitle, id),
      `${id}.recallTitle should use target script: ${copy.recallTitle}`,
    );
    assert.ok(
      languageHasScript(copy.watchDemo, id),
      `${id}.watchDemo should use target script: ${copy.watchDemo}`,
    );
  }
});

test("parseRecallJson clamps scores and drops empty points cleanly", () => {
  const source = "हामिद ने तीन पैसे में दादी अमीना के लिए लोहे का चिमटा खरीदा।";
  const parsed = parseRecallJson(
    JSON.stringify({
      score: 142.4,
      remembered: ["हामिद ने चिमटा खरीदा।", "   "],
      missed: [
        {
          point: "दुकानदार ने पहले छह पैसे माँगे थे।",
          question: "शुरुआती कीमत क्या थी?",
          expected_answer: "छह पैसे",
        },
        {
          point: "",
          question: "empty",
          expected_answer: "empty",
        },
      ],
      encouragement: "शाबाश!",
    }),
    "hi",
    source,
    "ईदगाह",
  );
  assert.ok(parsed);
  assert.equal(parsed.score, 100);
  assert.equal(parsed.remembered.length, 1);
  assert.equal(parsed.missed.length, 1);
  assert.equal(parsed.missed[0]?.expected_answer, "छह पैसे");
});

test("parseRecallJson returns null on malformed JSON or missing numeric score", () => {
  assert.equal(parseRecallJson("not json", "hi", "source"), null);
  assert.equal(parseRecallJson('{"score":"bad"}', "hi", "source"), null);
});

test("spoilerSafeExcerpt keeps full text at high progress and truncates at low progress", () => {
  const longText = Array.from(
    { length: 40 },
    (_, i) => `Sentence number ${i + 1} happens during the journey in the village.`,
  ).join(" ");
  assert.equal(spoilerSafeExcerpt(longText, 100), longText);
  assert.equal(spoilerSafeExcerpt(longText, 96), longText);
  const early = spoilerSafeExcerpt(longText, 30);
  assert.ok(early.length > 0 && early.length < longText.length);
  assert.ok(early.endsWith("."));
  assert.ok(!early.includes("Sentence number 40"));
});

test("reading-goal weekday calculation tracks Mon-Sun and today accurately", () => {
  assert.deepEqual([...GOAL_MINUTE_OPTIONS], [5, 10, 15, 20, 30]);
  const wed = new Date(2026, 11, 23); // Wednesday Dec 23, 2026
  const wedStamp = resolutionDateStamp(wed);
  const monStamp = resolutionDateStamp(new Date(2026, 11, 21));
  const days = getWeekDaysProgress(
    {
      goalMinutes: 15,
      dailyMinutes: { [monStamp]: 10, [wedStamp]: 15 },
      lastBook: null,
    },
    wed,
  );
  assert.equal(days.length, 7);
  assert.equal(days[0]?.active, true);
  assert.equal(days[1]?.active, false);
  assert.equal(days[2]?.active, true);
  assert.equal(days[2]?.isToday, true);
  assert.equal(days[6]?.active, false);
});

test("bookAwarePlaceholders adapts cleanly across Eidgah, Pride and Prejudice, and generic PDFs in all 10 languages", () => {
  for (const id of OUTPUT_LANGUAGE_IDS) {
    const eidgah = bookAwarePlaceholders(id, "ईदगाह (प्रेमचंद)");
    const pride = bookAwarePlaceholders(id, "Pride and Prejudice (opening)");
    const generic = bookAwarePlaceholders(id, "biology-chapter-3.pdf");

    assert.notEqual(eidgah.characterPlaceholder, pride.characterPlaceholder, `${id} pride should differ from eidgah`);
    assert.notEqual(eidgah.recallPlaceholder, pride.recallPlaceholder, `${id} pride recall should differ from eidgah`);
    assert.notEqual(eidgah.characterPlaceholder, generic.characterPlaceholder, `${id} generic should differ from eidgah`);
    assert.notEqual(eidgah.recallPlaceholder, generic.recallPlaceholder, `${id} generic recall should differ from eidgah`);
    assert.notEqual(pride.characterPlaceholder, generic.characterPlaceholder, `${id} generic should differ from pride`);
    assert.ok(languageHasScript(pride.characterPlaceholder, id), `${id} pride character uses target script`);
    assert.ok(languageHasScript(pride.recallPlaceholder, id), `${id} pride recall uses target script`);
    assert.ok(languageHasScript(generic.characterPlaceholder, id), `${id} generic character uses target script`);
    assert.ok(languageHasScript(generic.recallPlaceholder, id), `${id} generic recall uses target script`);
    assert.ok(languageHasScript(generic.askPlaceholder, id), `${id} ask placeholder uses target script`);
    assert.ok(languageHasScript(generic.characterQuestionPlaceholder, id), `${id} character question uses target script`);
  }
  const hiGeneric = bookAwarePlaceholders("hi", "Physics Notes.pdf");
  const hiPride = bookAwarePlaceholders("hi", "Pride and Prejudice (opening)");
  assert.ok(!/हामिद/.test(hiGeneric.characterPlaceholder));
  assert.ok(!/हामिद/.test(hiGeneric.recallPlaceholder));
  assert.ok(!/हामिद/.test(hiPride.characterPlaceholder));
  assert.ok(!/हामिद/.test(hiPride.recallPlaceholder));
  assert.ok(!/बेनेट/.test(hiGeneric.characterPlaceholder));
});

test("no UI, lib, or component source uses forbidden recall branding word", () => {
  const root = process.cwd();
  const dirs = ["app", "components", "lib"];
  const offenders: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|css|js|mjs)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        if (/smriti/i.test(text)) {
          offenders.push(path.relative(root, full));
        }
      }
    }
  }
  for (const d of dirs) {
    walk(path.join(root, d));
  }
  assert.deepEqual(offenders, []);
});
