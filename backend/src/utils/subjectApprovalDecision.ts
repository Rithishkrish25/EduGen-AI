export type SubjectApprovalDecision =
  | "create_pending_subject"
  | "resubmit_rejected_subject"
  | "request_assignment"
  | "already_assigned"
  | "assignment_already_pending"
  | "already_pending_own"
  | "already_pending_other";

/** Pure branch logic for a staff "Add Subject" request. */
export function decideSubjectRequest(input: {
  existingStatus: "approved" | "pending_approval" | "rejected" | null;
  existingCreatedBy: string | null;
  staffId: string;
  alreadyAssigned: boolean;
  assignmentRequestPending: boolean;
}): SubjectApprovalDecision {
  if (!input.existingStatus) return "create_pending_subject";
  if (input.existingStatus === "rejected") return "resubmit_rejected_subject";
  if (input.existingStatus === "pending_approval") {
    return input.existingCreatedBy === input.staffId
      ? "already_pending_own"
      : "already_pending_other";
  }
  // Existing approved subject: never duplicate it.
  if (input.alreadyAssigned) return "already_assigned";
  if (input.assignmentRequestPending) return "assignment_already_pending";
  return "request_assignment";
}

export function canGenerateQuestionPaper(approvalStatus: string): boolean {
  return approvalStatus === "approved";
}
