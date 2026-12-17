import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTemplateAnswerKey,
  generateTemplateQuestions,
  prepareQuestionsForExport,
  stripDemoMarkers,
} from "../src/utils/templateQuestionGenerator";
import { parseSyllabusText } from "../src/utils/syllabusParser";
import { tokenJaccardSimilarity } from "../src/utils/questionPaperSets";
import { extractTextFromBuffer } from "../src/services/textExtraction.service";

const TOPICS = [
  "Arrays and Linked Lists",
  "Stacks and Queues",
  "Binary Search Trees",
  "AVL Trees",
  "Graph Traversals",
  "Hashing Techniques",
  "Sorting Algorithms",
  "Dynamic Programming",
];

test("2-mark questions use define/list/state stems on syllabus topics", () => {
  const questions = generateTemplateQuestions({
    topics: TOPICS,
    marks: 2,
    bloomLevel: "L1",
    count: 8,
  });
  assert.equal(questions.length, 8);
  for (const question of questions) {
    assert.match(
      question.questionText,
      /^(Define|What is meant by|State|List|Give|Differentiate|Distinguish)/,
      question.questionText
    );
    assert.ok(question.questionText.length < 180, question.questionText);
    assert.ok(question.answerKey.keyPoints.length >= 1);
    assert.equal(
      question.answerKey.marksBreakdown.reduce((sum, e) => sum + e.marks, 0),
      2
    );
  }
  const mentioned = TOPICS.filter((topic) =>
    questions.some((q) => q.questionText.includes(topic.split(" and ")[0]))
  );
  assert.ok(mentioned.length >= 5, `topics covered: ${mentioned.join(", ")}`);
});

test("13/16-mark questions use explain-with-diagram/compare/design/analyse stems", () => {
  for (const marks of [13, 16]) {
    const questions = generateTemplateQuestions({
      topics: TOPICS,
      marks,
      bloomLevel: "L4",
      count: 6,
      variations: [
        { subtopic: TOPICS[0], angle: "define" },
        { subtopic: TOPICS[1], angle: "compare" },
        { subtopic: TOPICS[2], angle: "design" },
        { subtopic: TOPICS[3], angle: "scenario" },
        { subtopic: TOPICS[4], angle: "justify" },
        { subtopic: TOPICS[5], angle: "apply" },
      ],
    });
    assert.equal(questions.length, 6);
    const joined = questions.map((q) => q.questionText).join("\n");
    assert.match(joined, /diagram/i);
    assert.match(joined, /compare|contrast|differentiate/i);
    assert.match(joined, /design|analyse|analyze/i);
    for (const question of questions) {
      assert.ok(question.questionText.length > 70, question.questionText);
      assert.equal(
        question.answerKey.marksBreakdown.reduce((sum, e) => sum + e.marks, 0),
        marks,
        question.questionText
      );
      assert.ok(question.answerKey.keyPoints.length >= 4);
    }
  }
});

test("Bloom level drives command verbs (L6 design, L5 evaluate/justify)", () => {
  const create = generateTemplateQuestions({
    topics: TOPICS, marks: 16, bloomLevel: "L6", count: 3,
  });
  assert.ok(create.every((q) => /design|propose/i.test(q.questionText)), create.map(q=>q.questionText).join(" | "));
  const evaluate = generateTemplateQuestions({
    topics: TOPICS, marks: 13, bloomLevel: "L5", count: 3,
  });
  assert.ok(
    evaluate.every((q) => /evaluate|justify|analyse|compare/i.test(q.questionText)),
    evaluate.map((q) => q.questionText).join(" | ")
  );
});

test("no repeat across sets: Set B excludes Set A texts (exact + near-duplicate)", () => {
  const setA = generateTemplateQuestions({
    topics: TOPICS, marks: 13, bloomLevel: "L3", count: 8,
  });
  const setB = generateTemplateQuestions({
    topics: TOPICS,
    marks: 13,
    bloomLevel: "L3",
    count: 8,
    excludeTexts: setA.map((q) => q.questionText),
    seedOffset: setA.length,
  });
  assert.equal(setA.length, 8);
  assert.equal(setB.length, 8);
  for (const a of setA) {
    for (const b of setB) {
      assert.notEqual(a.questionText, b.questionText);
      assert.ok(
        tokenJaccardSimilarity(a.questionText, b.questionText) < 0.72,
        `near duplicate:\nA: ${a.questionText}\nB: ${b.questionText}`
      );
    }
  }
});

test("few topics still yield many distinct questions via subtopic+angle variation", () => {
  const questions = generateTemplateQuestions({
    topics: ["Binary Search Trees"],
    marks: 2,
    bloomLevel: "L2",
    count: 6,
    variations: [
      { subtopic: "Binary Search Trees — components and structure", angle: "define" },
      { subtopic: "Binary Search Trees — working process and stages", angle: "apply" },
      { subtopic: "Binary Search Trees — advantages, limitations and trade-offs", angle: "justify" },
      { subtopic: "Binary Search Trees — types and classification", angle: "compare" },
      { subtopic: "Binary Search Trees — applications and use cases", angle: "scenario" },
      { subtopic: "Binary Search Trees — key properties and rules", angle: "define" },
    ],
  });
  assert.equal(questions.length, 6);
  assert.equal(new Set(questions.map((q) => q.questionText)).size, 6);
});

test("generated questions and answer keys contain no demo labelling", () => {
  const questions = generateTemplateQuestions({
    topics: ["(Demo) Binary Search Trees", "Hashing Techniques - demo"],
    marks: 16,
    bloomLevel: "L4",
    count: 4,
  });
  assert.ok(questions.length > 0);
  for (const question of questions) {
    assert.doesNotMatch(question.questionText, /\bdemo\b/i);
    assert.doesNotMatch(question.answerKey.modelAnswer, /\bdemo\b/i);
    assert.doesNotMatch(question.answerKey.keyPoints.join(" "), /\bdemo\b/i);
  }
  assert.equal(stripDemoMarkers("Internal Test (Demo) - Set A"), "Internal Test - Set A");
  assert.equal(stripDemoMarkers("[Demo Mode] Question Paper"), "Question Paper");
  assert.equal(
    stripDemoMarkers("Demonstrate the working of a stack"),
    "Demonstrate the working of a stack"
  );
});

test("answer key points and marks breakdown sum to the question marks", () => {
  for (const marks of [2, 5, 6, 13, 16]) {
    const key = buildTemplateAnswerKey({
      topic: "Graph Traversals",
      marks,
      angle: "define",
    });
    assert.equal(key.marksBreakdown.reduce((sum, e) => sum + e.marks, 0), marks);
    assert.ok(key.keyPoints.length >= 1);
    assert.match(key.modelAnswer, /Graph Traversals/);
  }
});

test("export preparation keeps orphan questions and strips demo text", () => {
  const sections = [
    { id: "s1", section_name: "Part A", display_order: 1, answer_rule: "answer_all", answer_any_count: null },
  ];
  const questions = [
    { section_id: "s1", question_text: "Define a stack.", display_order: 1 },
    { section_id: "missing", question_text: "(Demo) Explain hashing in detail.", display_order: 2 },
  ];
  const prepared = prepareQuestionsForExport(sections, questions);
  assert.equal(prepared.questions.length, 2);
  assert.equal(prepared.sections.length, 2);
  const orphan = prepared.questions[1];
  assert.ok(prepared.sections.some((s) => s.id === orphan.section_id));
  assert.doesNotMatch(orphan.question_text, /\bdemo\b/i);

  const noSections = prepareQuestionsForExport([], questions);
  assert.equal(noSections.sections.length, 1);
  assert.equal(noSections.questions.length, 2);
});

/* ------------------------------ syllabus ------------------------------ */

const SYLLABUS = `
CS3401 DATA STRUCTURES
L T P C
3 0 0 3

UNIT I INTRODUCTION AND LINEAR STRUCTURES
Arrays, Linked Lists, Stacks, Queues and their applications

Unit 2: Trees
Binary Search Trees
- AVL Trees
- B-Trees and B+ Trees
Heap Structures

MODULE III - GRAPH ALGORITHMS (9)
Graph Representations, Breadth First Search, Depth First Search,
Shortest Path Algorithms

UNIT IV
SORTING AND SEARCHING
Bubble Sort, Merge Sort, Quick Sort, Binary Search

UNIT V HASHING AND ADVANCED TOPICS
Hash Functions, Collision Resolution, Dynamic Programming Basics

TEXT BOOKS
1. Data Structures by Example, Some Author, 2020
REFERENCES
1. Algorithms Illuminated
`;

test("syllabus parser detects UNIT I..V, titles and topics", () => {
  const parsed = parseSyllabusText(SYLLABUS);
  assert.equal(parsed.units.length, 5);
  assert.deepEqual(parsed.units.map((u) => u.unitNumber), [1, 2, 3, 4, 5]);
  assert.match(parsed.units[0].title, /INTRODUCTION/i);
  assert.match(parsed.units[1].title, /Trees/i);
  assert.match(parsed.units[3].title, /SORTING/i);
  const unit2Topics = parsed.units[1].topics.map((t) => t.name);
  assert.ok(unit2Topics.some((t) => /Binary Search Trees/i.test(t)), unit2Topics.join(", "));
  assert.ok(unit2Topics.some((t) => /AVL Trees/i.test(t)));
  const unit3Topics = parsed.units[2].topics.map((t) => t.name);
  assert.ok(unit3Topics.some((t) => /Breadth First Search/i.test(t)), unit3Topics.join(", "));
  // Trailing textbook/reference sections are not topics.
  const allTopics = parsed.units.flatMap((u) => u.topics.map((t) => t.name)).join(" | ");
  assert.doesNotMatch(allTopics, /Data Structures by Example|Algorithms Illuminated/);
  for (const unit of parsed.units) assert.ok(unit.topics.length >= 2, `unit ${unit.unitNumber}`);
});

test("syllabus parser handles collapsed PDF text with inline unit headings", () => {
  const collapsed =
    "UNIT I INTRODUCTION Arrays, Linked Lists, Stacks UNIT II TREES Binary Search Trees, AVL Trees, Heaps UNIT III GRAPHS Graph Traversal, Shortest Paths";
  const parsed = parseSyllabusText(collapsed);
  assert.equal(parsed.units.length, 3);
  assert.ok(parsed.units[0].topics.length >= 1);
});

test("syllabus parser reports zero units honestly for non-syllabus text", () => {
  const parsed = parseSyllabusText("This is a set of lecture notes about sorting.\nIt has no structure.");
  assert.equal(parsed.units.length, 0);
  assert.ok(parsed.warnings.length >= 1);
});

test("TXT syllabus extraction round-trips through the parser", async () => {
  const result = await extractTextFromBuffer(Buffer.from(SYLLABUS, "utf8"), "syllabus.txt");
  const parsed = parseSyllabusText(result.segments.map((s) => s.text).join("\n"));
  assert.equal(parsed.units.length, 5);
});

test("DOCX syllabus extraction round-trips through the parser", async () => {
  const { Document, Packer, Paragraph } = await import("docx");
  const doc = new Document({
    sections: [
      {
        children: SYLLABUS.split("\n").map((line) => new Paragraph(line)),
      },
    ],
  });
  const buffer = await Packer.toBuffer(doc);
  const result = await extractTextFromBuffer(buffer, "syllabus.docx");
  const parsed = parseSyllabusText(result.segments.map((s) => s.text).join("\n"));
  assert.equal(parsed.units.length, 5);
  assert.ok(parsed.units.every((unit) => unit.topics.length >= 1));
});

test("PDF syllabus extraction (pdf-parse) round-trips through the parser", async () => {
  const PDFDocument = (await import("pdfkit")).default;
  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ compress: false });
    const parts: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => parts.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
    for (const line of SYLLABUS.split("\n")) {
      if (line.trim()) doc.fontSize(11).text(line.trim());
    }
    doc.end();
  });
  const result = await extractTextFromBuffer(buffer, "syllabus.pdf");
  const parsed = parseSyllabusText(result.segments.map((s) => s.text).join("\n"));
  assert.equal(parsed.units.length, 5, JSON.stringify(parsed.units.map((u) => u.title)));
  assert.ok(parsed.units.every((unit) => unit.topics.length >= 1));
});

test("LibreOffice syllabus PDF extracted text detects 5 units (AD3501 regression)", () => {
  // Fixture mirrors pdf.js extraction of the real uploaded
  // AD3501-Deep-Learning-Syllabus.pdf (LibreOffice export): double
  // spaces, "(CO1)" heading tags, one wrapped topic line. The old
  // pdf-parse path rejected this file ("bad XRef entry") and the
  // content-stream fallback returned glyph codes, so zero units
  // were detected live.
  const extracted = [
    "AD3501 - DEEP LEARNING",
    "Department:  Artificial Intelligence and Data Science (AIDS)",
    "Year / Semester: III Year / V Semester",
    "Regulation:  Anna University Regulation 2021",
    "Credits: 3",
    "COURSE OUTCOMES",
    "CO1: Explain deep network basics, optimization and regularization concepts.",
    "CO2: Design  and analyse convolutional neural networks for image tasks.",
    "CO3: Apply recurrent neural networks and LSTM for sequence modelling.",
    "CO4: Evaluate deep learning models using performance metrics and hyperparameter",
    "tuning.",
    "CO5: Explain autoencoders and generative models including VAE and GAN.",
    "UNIT I - DEEP NETWORKS BASICS (CO1)",
    "Linear Algebra: Scalars, Vectors, Matrices and Tensors",
    "Probability  Distributions",
    "Gradient-based Optimization",
    "Machine Learning Basics: Capacity, Overfitting and Underfitting",
    "Hyperparameters and Validation Sets",
    "Estimators,  Bias and Variance",
    "Stochastic Gradient Descent",
    "Challenges Motivating Deep Learning",
    "Deep Feedforward Networks",
    "Regularization and Optimization",
    "UNIT II - CONVOLUTIONAL NEURAL NETWORKS (CO2)",
    "Convolution  Operation",
    "Sparse Interactions, Parameter Sharing and Equivariance",
    "Pooling",
    "Convolution  Variants: Strided, Tiled, Transposed and Dilated Convolutions",
    "CNN Learning: Nonlinearity Functions",
    "Loss Functions and Regularization",
    "Optimizers and Gradient Computation",
    "UNIT III - RECURRENT NEURAL NETWORKS (CO3)",
    "Unfolding Computational Graphs",
    "RNN Design Patterns: Acceptor, Encoder, Transducer",
    "Gradient Computation in RNN",
    "Sequence Modelling Conditioned on Contexts",
    "Bidirectional RNN and Sequence-to-Sequence RNN",
    "Deep Recurrent Networks and Recursive Neural Networks",
    "Long-Term Dependencies and Vanishing Gradient Problem",
    "Leaky Units: Skip Connections and Dropout",
    "Gated Architecture: LSTM",
    "UNIT IV - MODEL EVALUATION (CO4)",
    "Performance  Metrics: Accuracy, Precision, Recall, F1-Score, Confusion Matrix,",
    "ROC and AUC",
    "Baseline Models",
    "Hyperparameters: Manual Hyperparameter Tuning",
    "Automatic Hyperparameter Tuning",
    "Grid Search  and Random Search",
    "Debugging Strategies for Deep Learning Models",
    "UNIT V - AUTOENCODERS AND GENERATIVE MODELS (CO5)",
    "Autoencoders: Undercomplete Autoencoders",
    "Regularized  Autoencoders",
    "Stochastic Encoders and Decoders",
    "Learning with Autoencoders",
    "Deep Generative Models",
    "Variational  Autoencoders (VAE)",
    "Generative Adversarial Networks (GAN)",
  ].join("\n");
  const parsed = parseSyllabusText(extracted);
  assert.equal(parsed.units.length, 5);
  assert.deepEqual(parsed.units.map((u) => u.unitNumber), [1, 2, 3, 4, 5]);
  assert.match(parsed.units[0].title, /DEEP NETWORKS BASICS/i);
  assert.doesNotMatch(parsed.units[0].title, /CO1/);
  assert.match(parsed.units[1].title, /CONVOLUTIONAL/i);
  assert.match(parsed.units[4].title, /AUTOENCODERS/i);
  for (const unit of parsed.units) {
    assert.ok(unit.topics.length >= 5, `unit ${unit.unitNumber} topics`);
  }
  const allTopics = parsed.units.flatMap((u) => u.topics.map((t) => t.name)).join(" | ");
  assert.match(allTopics, /Stochastic Gradient Descent/);
  assert.match(allTopics, /Pooling/);
  assert.match(allTopics, /LSTM/);
});
