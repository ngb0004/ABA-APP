import { USERS } from "../auth";
import { defineTour } from "../tour";

// Not written yet: see tutorials/README.md ("Adding a tour"). Replace `pending` and `run`.
export default defineTour({
  key: "treatment-plan",
  as: USERS.bcba,
  start: "/",
  pending: true,
  async run() {
    throw new Error("The treatment-plan tour is not written yet");
  },
});
