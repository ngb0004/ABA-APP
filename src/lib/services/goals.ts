import { assertClientIdAccess } from "../access/clients";
import { goalNames } from "../goals/names";
import { withOrg, type OrgCtx } from "../db";
import { toDay, type Day } from "../dates";
import { renderTokens } from "../firewall";
import {
  diagnosisLinkIssues,
  duplicateRationales,
  fillMissingValues,
  missingValues,
  requiredCategoryChecks,
  unresolvedPlaceholders,
} from "../goals/checks";
import { assessmentCatalog } from "../assessments/catalog";
import { assessmentItem } from "../assessments/view";
import { suggestFromAreas, suggestGoals } from "../goals/suggest";
import { requirePermission } from "../permissions";
import { ForbiddenError } from "../log";
import { canSeeGroup } from "../sensitivity";
import { buildSourcedContext, loadClientData } from "../plan/context";
import { goalGraphSvg } from "../plan/graphs";
import { flatProgress } from "../plan/progress";
import { goalRemovalBlocker, loadGoalRemovalContext } from "./plans";

export async function goalsView(ctx: OrgCtx, clientId: string, asOf: Day) {
  requirePermission(ctx, "client:read");
  // Goal text, data and graphs are clinical (src/lib/sensitivity.ts); others use goalNamesView.
  if (!canSeeGroup(ctx.role, "clinical")) throw new ForbiddenError("goal:read_clinical");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const data = await loadClientData(tx, clientId);
    const sourced = buildSourcedContext(data, asOf);
    const has = (k: string) => sourced.has(k);
    // A value with nothing on record yet (a baseline before any data) reads "(no data yet)".
    const render = (t: string) => renderTokens(fillMissingValues(t, has), sourced, "html");
    const removal = await loadGoalRemovalContext(tx, clientId);
    const templates = await tx.goalTemplate.findMany({ orderBy: [{ domainNumber: "asc" }, { tier: "asc" }] });
    const latest = data.administrations.at(-1);
    const suggestions = latest
      ? suggestGoals(
          latest.scores.map((s) => ({
            level: s.level,
            domain: s.domain,
            milestone: s.milestone,
            score: s.score as 0.5 | 1,
            firstAdmin: s.firstAdmin,
          })),
        )
      : [];
    // Low-scoring ABLLS-R and AFLS areas (catalog: suggest_goals), latest confirmed of each.
    const catalog = assessmentCatalog();
    const areaSuggestions = suggestFromAreas(
      catalog,
      data.assessments.map((a) => assessmentItem(catalog, clientId, a)),
    ).map((s) => {
      // The best-fitting mapped domain with a template at this tier; the others are named too.
      const fits = s.goalBankDomains.map((d) =>
        templates.find((t) => t.domainNumber === d && t.tier === s.tier),
      );
      const template = fits.find(Boolean) ?? null;
      const alsoFits = [
        ...new Set(
          s.goalBankDomains
            .filter((d) => d !== template?.domainNumber)
            .map((d) => templates.find((t) => t.domainNumber === d)?.domainName)
            .filter((n): n is string => !!n),
        ),
      ];
      return { ...s, template, alsoFits };
    });
    const likes = data.goals.map((g) => ({
      id: g.id,
      category: g.category,
      objective: g.objective,
      rationale: g.rationale,
      replacementForGoalId: g.replacementForGoalId,
      diagnosisId: g.diagnosisId,
      deficitArea: g.deficitArea,
    }));
    // Goals are named, never numbered, in what readers see.
    const names = goalNames(data.goals);
    return {
      client: data.client,
      goals: data.goals.map((g) => {
        const pts = g.dataPoints.map((p) => ({ date: toDay(p.date), value: p.value }));
        return {
          ...g,
          name: names.get(g.id)!,
          objectiveHtml: render(g.objective),
          rationaleHtml: render(g.rationale),
          placeholders: [
            ...unresolvedPlaceholders(g.objective, g.rationale, g.sd, g.targetBehavior),
            ...missingValues(has, g.objective, g.rationale),
          ],
          // Why "Remove" is not offered (the server applies the same rule), or null when it is.
          removeBlocker: goalRemovalBlocker(
            removal.goals.find((r) => r.id === g.id)!,
            removal,
          ),
          flat: flatProgress(pts, g.measure, asOf).flat,
          graph: goalGraphSvg({
            title: names.get(g.id)!,
            measure: g.measure,
            points: pts,
            phaseChanges: g.phaseChanges.map((p) => ({ date: toDay(p.date), label: p.label })),
            masteryPct: g.masteryAccuracyPct,
          }),
        };
      }),
      templates,
      suggestions: suggestions.map((s) => ({
        ...s,
        template: templates.find((t) => t.domainNumber === s.goalBankDomain && t.tier === s.tier) ?? null,
      })),
      latestVerified: latest ?? null,
      areaSuggestions,
      categories: requiredCategoryChecks(likes),
      duplicates: duplicateRationales(likes),
      unlinked: diagnosisLinkIssues(likes, data.client.diagnoses),
      tokens: sourced
        .values()
        .filter((v) => v.key.startsWith("goal."))
        .map((v) => ({ key: v.key, label: v.label })),
    };
  });
}

/**
 * Goals for roles without the clinical group (auth coordinators): name, category and status only,
 * never the objective, rationale, data or graph.
 */
export async function goalNamesView(ctx: OrgCtx, clientId: string) {
  requirePermission(ctx, "client:read");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const client = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      select: { id: true, firstName: true, lastName: true },
    });
    const goals = await tx.goal.findMany({
      where: { clientId },
      orderBy: { ordinal: "asc" },
      // The objective is read only to name the goal (names can take a few of its words); it is not returned.
      select: { id: true, domain: true, category: true, objective: true, status: true, progressStatus: true },
    });
    const names = goalNames(goals);
    return {
      client,
      goals: goals.map((g) => ({
        id: g.id,
        name: names.get(g.id)!,
        category: g.category,
        status: g.status,
        progressStatus: g.progressStatus,
      })),
    };
  });
}
