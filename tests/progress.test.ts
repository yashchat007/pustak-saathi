import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  loadMissedQuestions,
  loadProgress,
  markMissedFixed,
  resetProgressMemoryForTests,
  saveMissedQuestion,
  saveProgress,
} from "../lib/progress";
import { resetDbForTests } from "../lib/db";
import { validateProgressSaveRequest } from "../lib/validate";

describe("progress memory fallback", () => {
  beforeEach(() => {
    resetProgressMemoryForTests();
    resetDbForTests();
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    delete process.env.POSTGRES_PRISMA_URL;
    delete process.env.DATABASE_URL_UNPOOLED;
  });

  it("saves and loads a quiz score without Postgres", async () => {
    const saved = await saveProgress({
      user_id: "user-1",
      book: "ईदगाह",
      score: 3.5,
      total: 5,
    });
    assert.equal(saved.stored, false);
    const loaded = await loadProgress("user-1");
    assert.equal(loaded.records[0]?.score, 3.5);
  });

  it("does not store the same missed question twice", async () => {
    const first = await saveMissedQuestion({
      user_id: "user-1",
      book: "ईदगाह",
      question: "हामिद कौन है?",
      expected_answer: "एक लड़का",
      user_answer: "पता नहीं",
    });
    const second = await saveMissedQuestion({
      user_id: "user-1",
      book: "ईदगाह",
      question: "हामिद कौन है?",
      expected_answer: "एक लड़का",
      user_answer: "एक बच्चा",
    });
    assert.equal(second.item.id, first.item.id);
    const listed = await loadMissedQuestions("user-1");
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items[0]?.user_answer, "एक बच्चा");
  });

  it("stores a missed question and marks it fixed", async () => {
    const saved = await saveMissedQuestion({
      user_id: "user-1",
      book: "ईदगाह",
      question: "हामिद कौन है?",
      expected_answer: "एक लड़का",
      user_answer: "पता नहीं",
    });
    assert.equal(saved.stored, false);
    const listed = await loadMissedQuestions("user-1");
    assert.equal(listed.items.length, 1);
    const fixed = await markMissedFixed("user-1", saved.item.id);
    assert.equal(fixed.item?.fixed, true);
  });
});

describe("validateProgressSaveRequest", () => {
  it("accepts half-point quiz scores", () => {
    assert.equal(
      validateProgressSaveRequest({
        user_id: "user-1",
        book: "ईदगाह",
        score: 3.5,
        total: 5,
      }).ok,
      true,
    );
  });
});
