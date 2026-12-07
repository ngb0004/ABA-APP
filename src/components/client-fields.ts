import type { FieldSpec } from "./record-form";
import { RECORDED_EVENTS } from "@/lib/payors/evaluate";
import { eventOptions } from "@/lib/payors/event-labels";

/** Client detail fields, shared by the new-client and edit forms. */
export const clientFields: FieldSpec[] = [
  { name: "firstName", label: "First name" },
  { name: "lastName", label: "Last name" },
  { name: "preferredName", label: "Preferred name", optional: true },
  { name: "dob", label: "Date of birth", type: "date" },
  { name: "sex", label: "Sex", optional: true },
  { name: "serviceAddress.line1", label: "Service address" },
  { name: "serviceAddress.city", label: "City" },
  { name: "serviceAddress.state", label: "State", placeholder: "GA" },
  { name: "serviceAddress.zip", label: "ZIP" },
  { name: "hasIep", label: "Has an IEP or IFSP", type: "checkbox" },
  {
    name: "events",
    label: "Payor events that have occurred",
    type: "checkboxes",
    // In words; the new-client page adds what each payor requires, from the payor rules.
    options: eventOptions(RECORDED_EVENTS, []),
  },
  {
    name: "guardians",
    label: "Guardians",
    type: "list",
    addLabel: "Add guardian",
    fields: [
      { name: "name", label: "Name" },
      { name: "relationship", label: "Relationship", placeholder: "mother" },
      { name: "legalCustody", label: "Legal custody", type: "checkbox" },
      {
        name: "canSign",
        label: "May sign",
        type: "checkbox",
        help: "Tick if this guardian may sign the plan and consents.",
        checkedHelp:
          "Marked as may sign. The client page lists them as a signer once the custody arrangement is recorded in the parent intake and they have legal custody.",
      },
    ],
  },
];
