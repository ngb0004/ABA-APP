import { ApproveGoalSchema } from "@/lib/goals/goal-patch";
import { api, readJson } from "@/lib/server/api";
import { goalApprovalProgress } from "@/lib/services/celebrations";
import { approveGoal } from "@/lib/services/plans";

/** Approves what the approver was shown (`expected`); a goal that changed since is a 409. */
export const POST = api<{ id: string }>(async (req, ctx, { id }) => {
  const { expected } = await readJson(req, ApproveGoalSchema);
  const saved = await approveGoal(ctx, id, { expected });
  // Counts only, so the approver can be congratulated when every goal is approved (only when this
  // request approved the goal, so a repeat click celebrates nothing).
  if (!saved.newlyApproved) return saved;
  return { ...saved, progress: await goalApprovalProgress(ctx, id) };
});
