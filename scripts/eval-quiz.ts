import { runOfflineQuizEval } from "../lib/eval-quiz";

async function main(): Promise<void> {
  const result = await runOfflineQuizEval();
  console.log(`Offline quiz eval: ${result.passed}/${result.total} passed.`);
  if (result.failed.length > 0) {
    for (const item of result.failed) {
      console.log(`Case ${item.id}: expected ${item.expected}, got ${item.actual}`);
    }
    process.exitCode = 1;
  }
}

void main();
