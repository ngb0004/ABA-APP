/**
 * Fill-in templates for each plan section, for BCBAs who write a section themselves.
 *
 * Each template states the section's purpose in plain language and gives a short
 * skeleton: a heading and a bracketed prompt per part. The wording is our own
 * (CLAUDE.md rules 9 and 10): no assessment protocol text, payor form wording, or
 * other practice's template wording. Prompts contain no digits, so text started
 * from a template never trips the numeric firewall, and every prompt is a bracket
 * placeholder, so a section cannot be approved until each one is filled in.
 * Restricted intake topics are named in general terms only, never answered here.
 *
 * The information-needed checklist is not stored here: the info panel shows the
 * section's own required items for the plan (static, intake, and payor items),
 * so it always matches the checklist the section is approved against.
 */
import type { LegacySectionKey, SectionKey } from "./sections";

export type SectionTemplate = {
  /** One plain-language paragraph: what this section is for. */
  purpose: string;
  /** The skeleton: a heading and a bracketed prompt for each part. */
  outline: { heading: string; prompt: string }[];
};

const t = (purpose: string, ...outline: [string, string][]): SectionTemplate => ({
  purpose,
  outline: outline.map(([heading, prompt]) => ({ heading, prompt })),
});

const RESTRICTED_NOTE: [string, string] = [
  "Additional history",
  "Write: Additional history is documented separately by the BCBA, or delete this heading if there is none",
];

export const SECTION_TEMPLATES: Record<SectionKey | LegacySectionKey, SectionTemplate> = {
  // ------------------------------------------------------------ current structure
  client_information: t(
    "Says what is being requested and for whom. Name, date of birth, member ID, guardian, and provider details are filled in from the record, so this section only needs the type of request, the services asked for, and the key dates.",
    [
      "Request",
      "State whether this is an initial assessment, initial treatment, or continued treatment request",
    ],
    ["Services requested", "Summarize the services requested in one sentence"],
    [
      "Assessments",
      "Name the initial assessment and the current reassessment; their dates come from the record",
    ],
    ["Guardian", "Confirm the parent, guardian, or legal representative and their contact on file"],
  ),
  diagnosis_and_referral: t(
    "Documents the qualifying diagnosis and how the client came to services: who diagnosed the client and when, the tools used, any other diagnoses, and who referred.",
    ["Diagnosis", "State the autism diagnosis and level of support; the code comes from the record"],
    ["Diagnostician", "Name the diagnosing provider and their credentials"],
    ["Diagnostic tools", "List the diagnostic tools used"],
    ["Other diagnoses", "List co-occurring diagnoses, or write none"],
    ["Referral", "Name the referral source and the ordering provider"],
  ),
  biopsychosocial: t(
    "Gives the background a reviewer needs to understand the client: family and living situation, medical and developmental history, medications, school, past and current services, and what the caregivers are most concerned about. Sensitive history goes only in the BCBA-only statement in the checklist below, never in this text.",
    ["Family and living situation", "Describe who the client lives with and the family structure"],
    [
      "Medical and developmental history",
      "Summarize medical history, allergies, current medications, and milestones",
    ],
    ["School", "Describe the current school or daycare placement and supports"],
    ["Services", "List prior ABA services and other current services, or write none"],
    ["Caregiver concerns", "Summarize the caregivers' main concerns and priorities"],
    RESTRICTED_NOTE,
  ),
  direct_observation: t(
    "Describes how the client presents in person: what you observed in each setting where services happen, and the client's strengths and challenges across the core areas. Detailed scores belong in the assessment section.",
    ["Observations", "For each setting where services occur, describe what you observed"],
    ["Communication", "Describe strengths and challenges in communication"],
    ["Social and play", "Describe strengths and challenges in social interaction and play"],
    ["Adaptive skills", "Describe strengths and challenges in daily living skills"],
    ["Behavior", "Describe behavior that affects learning or safety"],
    [
      "Progress since last authorization",
      "For a reauthorization, summarize what has changed since the last period",
    ],
  ),
  assessment_results: t(
    "Reports the standardized assessments used for this plan and what they show, and explains how the results led to the goals chosen. This is the one section that reports assessment scores in detail.",
    ["Assessments given", "For each tool, name the form used and who responded or administered it"],
    [
      "Results",
      "Describe the strongest and weakest areas for each tool; Draft with AI adds the scores from the record",
    ],
    ["Change over time", "For a reauthorization, compare the current results with the previous assessment"],
    ["Target selection", "Explain how the results shaped which goals were prioritized"],
    ["Outcome measures", "Include any outcome measures the payor requires, or write none"],
    ["Score checks", "Note any flagged scores you verified against the protocol, or write none"],
  ),
  goal_summary: t(
    "Gives a short overview of all goals for the period by status and how the client has responded to treatment overall. Goal-by-goal detail belongs in the goal sections.",
    [
      "Goals by status",
      "Describe the goals by status (mastered, in progress, on hold, new); Draft with AI adds the counts",
    ],
    [
      "Response to treatment",
      "Describe the overall response, or state that this is the first treatment period",
    ],
    ["Changes made", "Describe what was changed where progress was lacking, or write none"],
  ),
  skill_acquisition_goals: t(
    "Introduces the skill goals by area and, for a reauthorization, summarizes progress on each one. The goal sentences, baselines, and graphs are shown from the goal records, so they do not need to be retyped here.",
    ["Goals by area", "Introduce the skill goals grouped by area and why each area matters"],
    ["Progress", "For each goal, compare baseline and current performance"],
    ["Barriers", "Name barriers for goals that are not progressing and what will change, or write none"],
    ["Scope", "Confirm no goal is academic, vocational, or duplicated by another service"],
  ),
  behavior_intervention_plan: t(
    "Describes the behaviors targeted for reduction, why they likely happen, and the plan to address them: the replacement behavior taught for each, and the prevention, response, and de-escalation strategies.",
    ["Behavior assessment", "Give the method and setting of the behavior assessment, or write none"],
    ["Target behaviors", "Define each target behavior in observable terms"],
    ["Function", "State the likely function of each target behavior"],
    ["Replacement behaviors", "Name the replacement behavior paired with each target behavior"],
    ["Strategies", "Describe prevention, teaching, response, and de-escalation strategies"],
    ["Safety", "Describe safety concerns and how staff will keep everyone safe"],
  ),
  behavior_reduction_goals: t(
    "Summarizes the behavior reduction goals and, for a reauthorization, how each behavior has changed. Strategies are in the behavior intervention plan and do not need repeating.",
    ["Goals", "Introduce each behavior reduction goal"],
    ["Progress", "For each behavior, compare baseline and current levels and note any variability"],
    ["Program changes", "Describe changes made to the plan this period, or write none"],
  ),
  caregiver_training_goals: t(
    "Describes what caregivers are learning and how it is measured. Each goal should measure something the caregiver does, not just attendance.",
    ["Caregiver goals", "Describe each caregiver goal and the caregiver skill it measures"],
    ["Participation", "Summarize caregiver participation and any barriers"],
    ["Progress", "Describe progress on each caregiver goal toward mastery"],
    ["Generalization", "Explain how you will measure caregivers using skills at home and in the community"],
  ),
  group_goals: t(
    "Used only when group treatment is requested. Explains why the client is ready for and needs group treatment and lists the group goals separately.",
    ["Readiness", "Describe the client's readiness to learn in a group without one-to-one support"],
    ["Medical necessity", "Explain why group treatment is needed"],
    ["Group goals", "List each group goal separately with its baseline"],
  ),
  generalization_maintenance: t(
    "Explains how skills will carry over to other people, places, and materials, and how mastered skills will be kept up over time.",
    ["Generalization", "Describe how skills will be practiced across people, settings, and materials"],
    ["Maintenance", "Describe how mastered skills will be checked and maintained"],
  ),
  coordination_of_care: t(
    "Documents how you work with the client's other providers: physician, school, and other therapists, and whether a release is on file to share information.",
    ["Providers", "List the other providers and school staff you coordinate with, or write none"],
    ["Coordination", "Describe how and how often you communicate, and which goals it supports"],
    ["Release", "State whether a release for provider communication is on file, or note a refusal"],
  ),
  transition_fade_plan: t(
    "Describes how services will step down as goals are met, and any transitions ahead such as school or adult services.",
    ["Fading", "Describe how service intensity will step down as goals are mastered"],
    ["Milestones", "Tie each step down to goal milestones"],
    ["Transitions", "Describe upcoming transitions and how you will prepare for them, or write none"],
  ),
  discharge_criteria: t(
    "States, for this client, what must be achieved before services end and where the client goes next.",
    ["Discharge criteria", "State individualized, measurable discharge criteria by goal area"],
    ["Discharge plan", "Describe the next level of care and the community resources or services lined up"],
  ),
  crisis_plan: t(
    "The safety plan for staff: every safety concern on record, what sets it off, how to prevent and calm it, and who to contact in an emergency.",
    ["Safety concerns", "List every staff safety flag on record"],
    ["Triggers and prevention", "For each concern, describe triggers and prevention steps"],
    ["De-escalation", "Describe de-escalation steps and when to pause or end a session"],
    ["Emergency procedures", "Give the emergency contacts and the steps staff follow in an emergency"],
  ),
  school_plan: t(
    "Used only when services are delivered at school. Describes the school targets, how you coordinate with school staff, and how school services will fade.",
    [
      "School plan on file",
      "State whether the most recent IEP, IFSP, or school accommodation plan is attached, or write none",
    ],
    ["School targets", "Describe each school-setting target with its baseline and current data"],
    ["Coordination", "Describe how you work with school staff and when targets occur in the school day"],
    ["Fading", "Describe the plan for fading school services"],
  ),
  barriers_to_treatment: t(
    "Lists what is getting in the way of treatment (scheduling, staffing, home environment, gaps in services) and what is being done about each.",
    ["Barriers", "List each barrier to treatment, or write none"],
    ["Plan", "For each barrier, describe the steps taken or planned to address it"],
  ),
  medical_necessity: t(
    "Explains why the client needs the requested amount of treatment: how it connects to the core deficits, current functioning, safety, the goals, and the response so far, and why less would not be enough.",
    ["Core deficits", "Tie the request to the client's core deficits and current functioning"],
    ["Hours and goals", "Link each requested block of hours to the goals and data that support it"],
    ["Why not fewer hours", "Explain why a lower intensity would not meet the client's needs"],
    ["Changes", "Explain why the services or hours changed from the last request, or write none"],
  ),
  service_recommendations: t(
    "States the services you recommend by code, how supervision will work, and how much of the current authorization has been used.",
    [
      "Services by code",
      "Name each recommended code and its purpose; Draft with AI adds hours and units from the authorization",
    ],
    ["Supervision", "Describe the supervision plan and the supervisor's credentials"],
    ["Utilization", "For a reauthorization, summarize use of the current authorization"],
    ["Family availability", "Confirm the hours fit the family's availability, or explain the difference"],
  ),
  anticipated_schedule: t(
    "Shows a typical week of services by day, service, and location, matching the requested hours and the family's availability.",
    ["Weekly schedule", "List each day with the service, location, and part of the day (morning, afternoon)"],
    ["Fit", "Confirm the schedule matches the requested hours and when the family is available"],
  ),
  telehealth_readiness: t(
    "Used only when services are delivered by telehealth. Confirms the client and family are ready for telehealth and that consent is on file.",
    ["Readiness", "Answer the telehealth readiness checklist for the client and family"],
    ["Services by telehealth", "Name which services will be delivered by telehealth"],
    ["Consent", "Confirm signed telehealth consent is on file"],
  ),
  signatures_attestation: t(
    "Gives the provider details, your attestation, and the signatures. Provider name, credentials, and address come from your organization settings.",
    ["Provider", "Confirm the provider name, credentials, and address"],
    ["Attestation", "Write your attestation that the plan reflects your clinical judgment"],
    [
      "Supervising BCBA",
      "Type your name and credentials; date the signature when you sign the exported plan",
    ],
    ["Guardian signatures", "Name each guardian who may sign, based on the custody answers"],
    ["Consent", "Confirm signed consent for treatment is on file"],
  ),

  // ------------------------------------------------------------ legacy structure
  identifying: t(
    "Says why the client was referred and what services are requested. Identifying details come from the record.",
    ["Reason for referral", "Describe why the client was referred and by whom"],
    ["Services requested", "Summarize the services requested"],
    ["Guardian", "Name each guardian who may sign, based on the custody answers"],
  ),
  background: t(
    "Gives the developmental, medical, school, and family background relevant to treatment. Sensitive history goes only in the BCBA-only statement in the checklist below, never in this text.",
    [
      "Developmental and medical history",
      "Summarize developmental history, medical history, and medications",
    ],
    ["School", "Describe the current school placement"],
    ["Family", "Describe the family and living situation"],
    RESTRICTED_NOTE,
  ),
  assessment: t(
    "Reports the assessments used, what they show, and how the results led to the goals chosen.",
    ["Assessments given", "List each tool given"],
    ["Results", "Summarize strengths and the lowest areas"],
    ["Target selection", "Explain how the results shaped which goals were prioritized"],
    ["Score checks", "Note any flagged scores you verified against the protocol, or write none"],
  ),
  behavior: t(
    "Describes the behaviors of concern, why they likely happen, and the safety concerns reported at intake.",
    ["Target behaviors", "Describe each target behavior in observable terms"],
    ["Function", "State the likely function of each behavior"],
    ["Safety", "Describe safety concerns reported at intake"],
  ),
  skill_goals: t(
    "Introduces the skill goals and, for a reauthorization, summarizes progress on each one.",
    ["Goals by area", "Introduce the skill goals grouped by area"],
    ["Progress", "For each goal, compare baseline and current performance"],
  ),
  behavior_goals: t(
    "Summarizes the behavior reduction goals, the replacement behavior for each, the strategies used, and how progress is measured.",
    ["Goals", "Introduce each behavior reduction goal and its replacement behavior"],
    ["Strategies", "Describe prevention, teaching, and response strategies"],
    ["Measurement", "Describe how progress is measured"],
  ),
  caregiver: t(
    "Describes what caregivers are learning, the skills they will practice, and how their use of those skills is measured.",
    ["Caregiver goals", "Describe each caregiver goal and the caregiver skill it measures"],
    ["Generalization", "Explain how you will measure caregivers using skills at home"],
  ),
  services: t(
    "States the services you recommend by code and explains why each requested block of hours is needed.",
    [
      "Services by code",
      "Name each recommended code and its purpose; Draft with AI adds hours and units from the authorization",
    ],
    ["Medical necessity", "Link each requested block of hours to the goals and data that support it"],
    ["Family availability", "Confirm the hours fit the family's availability, or explain the difference"],
  ),
  coordination: t(
    "Documents how you work with the client's physician, school, and other therapy providers.",
    ["Providers", "List the other providers and school staff you coordinate with, or write none"],
    ["Coordination", "Describe how and how often you communicate"],
  ),
  crisis: t(
    "The safety plan for staff: every safety concern on record and the emergency procedures.",
    ["Safety concerns", "List every staff safety flag on record and how staff respond to each"],
    ["Emergency procedures", "Give the emergency contacts and the steps staff follow in an emergency"],
  ),
  transition: t(
    "Describes how services will fade as goals are met and what must be achieved before discharge.",
    ["Fading", "Describe how services will step down, tied to goal mastery"],
    ["Discharge criteria", "State the criteria for discharge"],
  ),
};

/** The skeleton a BCBA starts from: each heading followed by its bracketed prompt. */
export function templateText(key: string): string | null {
  const tpl = SECTION_TEMPLATES[key as SectionKey | LegacySectionKey];
  if (!tpl) return null;
  return tpl.outline.map((o) => `${o.heading}\n[${o.prompt}]`).join("\n\n");
}
