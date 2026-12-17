import { test } from "node:test";
import assert from "node:assert/strict";
import { SEED_DEPARTMENTS, SEED_SUBJECT } from "../src/scripts/seedData";
import { validateSetupAdminInput } from "../src/utils/setupAdminValidation";

test("seed departments are AIDS/CSE/ECE/IT", () => {
  assert.deepEqual(
    SEED_DEPARTMENTS.map((d) => d.code),
    ["AIDS", "CSE", "ECE", "IT"]
  );
});

test("AD3501 Deep Learning: AIDS sem 5, exact 5 units, topics, CO1-CO5", () => {
  assert.equal(SEED_SUBJECT.code, "AD3501");
  assert.equal(SEED_SUBJECT.name, "Deep Learning");
  assert.equal(SEED_SUBJECT.departmentCode, "AIDS");
  assert.equal(SEED_SUBJECT.semester, 5);
  assert.deepEqual(
    SEED_SUBJECT.units.map((u) => u.title),
    [
      "Deep Networks Basics",
      "CNN",
      "RNN",
      "Model Evaluation",
      "Autoencoders and Generative Models",
    ]
  );
  for (const unit of SEED_SUBJECT.units) {
    assert.ok(unit.topics.length >= 3, `${unit.title} needs topics`);
    assert.equal(new Set(unit.topics).size, unit.topics.length);
  }
  assert.deepEqual(
    SEED_SUBJECT.courseOutcomes.map((c) => c.code),
    ["CO1", "CO2", "CO3", "CO4", "CO5"]
  );
  for (const co of SEED_SUBJECT.courseOutcomes) {
    assert.ok(co.description.length > 20);
  }
});

test("setup-admin validation accepts a valid first admin", () => {
  const result = validateSetupAdminInput({
    fullName: "  Rithish Krishna A ",
    email: " Admin@Example.com ",
    password: "correct-horse-1",
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.input.fullName, "Rithish Krishna A");
    assert.equal(result.input.email, "admin@example.com");
  }
});

test("setup-admin validation rejects missing/short/invalid fields", () => {
  for (const body of [
    null,
    {},
    { fullName: "", email: "a@b.com", password: "longenough1" },
    { fullName: "A", email: "not-an-email", password: "longenough1" },
    { fullName: "A", email: "a@b.com", password: "short" },
    { fullName: "A", email: "a@b.com", password: "x".repeat(129) },
    { fullName: "A", email: "a@b.com" },
  ]) {
    assert.equal(validateSetupAdminInput(body).ok, false);
  }
});
