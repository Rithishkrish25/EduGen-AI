import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canGenerateQuestionPaper,
  decideSubjectRequest,
} from "../src/utils/subjectApprovalDecision";

const base = {
  existingCreatedBy: null,
  staffId: "staff-1",
  alreadyAssigned: false,
  assignmentRequestPending: false,
};

test("new subject code creates a pending subject for admin approval", () => {
  assert.equal(
    decideSubjectRequest({ ...base, existingStatus: null }),
    "create_pending_subject"
  );
});

test("existing approved code requests assignment instead of duplicating", () => {
  assert.equal(
    decideSubjectRequest({ ...base, existingStatus: "approved" }),
    "request_assignment"
  );
  assert.equal(
    decideSubjectRequest({
      ...base,
      existingStatus: "approved",
      alreadyAssigned: true,
    }),
    "already_assigned"
  );
  assert.equal(
    decideSubjectRequest({
      ...base,
      existingStatus: "approved",
      assignmentRequestPending: true,
    }),
    "assignment_already_pending"
  );
});

test("pending code is not duplicated; rejected code can be resubmitted", () => {
  assert.equal(
    decideSubjectRequest({
      ...base,
      existingStatus: "pending_approval",
      existingCreatedBy: "staff-1",
    }),
    "already_pending_own"
  );
  assert.equal(
    decideSubjectRequest({
      ...base,
      existingStatus: "pending_approval",
      existingCreatedBy: "staff-2",
    }),
    "already_pending_other"
  );
  assert.equal(
    decideSubjectRequest({ ...base, existingStatus: "rejected" }),
    "resubmit_rejected_subject"
  );
});

test("question papers only for admin-approved subjects", () => {
  assert.equal(canGenerateQuestionPaper("approved"), true);
  assert.equal(canGenerateQuestionPaper("pending_approval"), false);
  assert.equal(canGenerateQuestionPaper("rejected"), false);
});
