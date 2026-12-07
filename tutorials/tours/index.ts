/** Every tour, by manifest key. Each section's tour lives in its own module (tutorials/tours/<key>.ts). */
import type { TourDef } from "../tour";
import assessments from "./assessments";
import audit from "./audit";
import clients from "./clients";
import gettingStarted from "./getting-started";
import goals from "./goals";
import intake from "./intake";
import payors from "./payors";
import reauthPacket from "./reauth-packet";
import records from "./records";
import team from "./team";
import treatmentPlan from "./treatment-plan";

export const TOURS: readonly TourDef[] = [
  gettingStarted,
  clients,
  intake,
  assessments,
  goals,
  treatmentPlan,
  reauthPacket,
  records,
  payors,
  team,
  audit,
];
