import type { MergeGroupData } from "@/components/entities/types";
import { levelText } from "./name-format";
import { defaultChoice, groupApartText, groupCombineText, type Choice, type Item } from "./name-items";
import {
  combineStep, groupApartSteps, groupCombineSteps, levelStep, noStep, separateMemberStep, type Step,
} from "./name-requests";
import type { AlsoCalled, Level, NameTarget } from "./types";

// Each owner action as its requests and its toast (docs/entities-mockup.html
// act, combine, reject, separate, combineGroups, keepApart).

export interface Action {
  steps: Step[];
  text: string;
}

/** null when every name already has the level. */
export function levelAction(items: Item[], level: Level, now: Date): Action | null {
  const changed = items.filter((i) => i.target.attention !== level);
  if (changed.length === 0) return null;
  return { steps: changed.map((i) => levelStep(i.target, level)), text: levelText(changed.map((i) => i.target.name), level, now) };
}

export function combineAction(main: Item, others: Item[]): Action {
  return {
    steps: [combineStep(main.target, others.map((o) => o.target))],
    text: `Combined ${others.length + 1} names as ${main.target.name}.`,
  };
}

function sameAsTarget(item: Item): NameTarget | null {
  const sameAs = item.row?.sameAs ?? null;
  if (sameAs === null) return null;
  return { id: sameAs.id, nameNorm: sameAs.nameNorm, name: sameAs.name, attention: null };
}

/** Combine on the "Same as" line: the name joins the suggested name. */
export function suggestedAction(item: Item): Action | null {
  const main = sameAsTarget(item);
  if (main === null) return null;
  return { steps: [combineStep(main, [item.target])], text: `Combined ${item.target.name} into ${main.name}.` };
}

/** No on the "Same as" line. */
export function noAction(item: Item): Action | null {
  const other = sameAsTarget(item);
  if (other === null) return null;
  return { steps: [noStep(item.target, other)], text: `${item.target.name} and ${other.name} stay separate.` };
}

/** `mainLevel`: the main's level now, which the Undo keeps. */
export function separateAction(member: AlsoCalled, mainId: number, mainLevel: Level | null): Action {
  return { steps: [separateMemberStep(member.id, mainId, mainLevel)], text: `${member.name} is a separate name again.` };
}

function choiceSteps(choice: Choice): Step[] {
  const mainId = Number(choice.mainId);
  const kept = choice.kept.filter((id) => id !== choice.mainId).map(Number);
  return groupCombineSteps(mainId, kept, choice.apart.map(Number));
}

/** `choice` from the group dialog; null combines every name under the first. */
export function groupCombineAction(groups: MergeGroupData[], choice: Choice | null): Action {
  const choices = groups.map((g) => choice ?? defaultChoice(g));
  return { steps: choices.flatMap(choiceSteps), text: groupCombineText(groups, choices[0]) };
}

export function groupApartAction(groups: MergeGroupData[]): Action {
  return { steps: groups.flatMap((g) => groupApartSteps(g.members.map((m) => Number(m.id)))), text: groupApartText(groups) };
}
